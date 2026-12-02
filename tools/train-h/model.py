"""VietOCR vgg_transformer compatible with best_ep11.pth (Apache-2.0).

Architecture: pbcquoc/vietocr, backbone/vgg.py and seqmodel/transformer.py.
Export uses explicit attention to avoid traced, fixed-length MHA reshapes.
No upstream code, pretrained backbone, or data is downloaded at import time.
"""
import math
from pathlib import Path

import torch
from torch import nn
from torch.nn import functional as F

VOCAB_SHA256 = '17f72cc46a4c2ac47bde547964df342d5b110eb325b3018940df173f43438da1'


class Backbone(nn.Module):
    def __init__(self):
        super().__init__()
        layers = []
        channels = 3
        for block, (out_channels, count) in enumerate([(64, 2), (128, 2), (256, 4), (512, 4), (512, 4)]):
            for _ in range(count):
                layers.extend([nn.Conv2d(channels, out_channels, 3, padding=1), nn.BatchNorm2d(out_channels), nn.ReLU(True)])
                channels = out_channels
            stride = [(2, 2), (2, 2), (2, 1), (2, 1), (1, 1)][block]
            layers.append(nn.AvgPool2d(stride, stride))
        self.features = nn.Sequential(*layers)
        self.dropout = nn.Dropout(.5)
        self.last_conv_1x1 = nn.Conv2d(512, 256, 1)

    def forward(self, image):
        conv = self.last_conv_1x1(self.dropout(self.features(image)))
        return conv.transpose(-1, -2).flatten(2).permute(2, 0, 1)


class Position(nn.Module):
    def __init__(self):
        super().__init__()
        pe = torch.zeros(1024, 256)
        position = torch.arange(1024).float().unsqueeze(1)
        divisor = torch.exp(torch.arange(0, 256, 2).float() * (-math.log(10000) / 256))
        pe[:, 0::2], pe[:, 1::2] = torch.sin(position * divisor), torch.cos(position * divisor)
        self.register_buffer('pe', pe.unsqueeze(1))
        self.dropout = nn.Dropout(.1)

    def forward(self, value):
        return self.dropout(value + self.pe[:value.shape[0]])


class Model(nn.Module):
    def __init__(self):
        super().__init__()
        self.cnn = nn.Sequential()
        self.cnn.add_module('model', Backbone())
        self.transformer = nn.Module()
        self.transformer.embed_tgt = nn.Embedding(233, 256)
        self.transformer.pos_enc = Position()
        self.transformer.transformer = nn.Transformer(256, 8, 6, 6, 2048, .1)
        self.transformer.fc = nn.Linear(256, 233)

    def encode(self, image):
        src = self.transformer.pos_enc(self.cnn(image) * 16)
        return self.transformer.transformer.encoder(src)

    def decode(self, tokens, memory):
        tgt = self.transformer.pos_enc(self.transformer.embed_tgt(tokens) * 16)
        mask = torch.full((tokens.shape[0], tokens.shape[0]), float('-inf'), device=tokens.device).triu(1)
        output = self.transformer.transformer.decoder(tgt, memory, tgt_mask=mask)
        return self.transformer.fc(output.transpose(0, 1))

    def forward(self, image, tokens):
        return self.decode(tokens, self.encode(image))


def load_model(checkpoint: Path):
    model = Model()
    # Restricted unpickler; do not execute model-repository Python.
    state = torch.load(checkpoint, map_location='cpu', weights_only=True)
    model.load_state_dict(state, strict=True)
    return model


def attention(module, query, key, value, causal=False):
    weights = module.in_proj_weight.chunk(3)
    biases = module.in_proj_bias.chunk(3)
    q, k, v = [F.linear(x, w, b).permute(1, 0, 2).reshape(x.shape[1], x.shape[0], 8, 32).transpose(1, 2)
               for x, w, b in zip((query, key, value), weights, biases)]
    scores = (q * (32 ** -.5)) @ k.transpose(-1, -2)
    if causal:
        row = torch.arange(query.shape[0], device=query.device).unsqueeze(1)
        col = torch.arange(key.shape[0], device=key.device).unsqueeze(0)
        scores = scores.masked_fill(col > row, float('-inf'))
    result = (scores.softmax(-1) @ v).transpose(1, 2).reshape(query.shape[1], query.shape[0], 256).transpose(0, 1)
    return module.out_proj(result)


class Encoder(nn.Module):
    def __init__(self, model):
        super().__init__()
        self.model = model

    def forward(self, image):
        x = self.model.transformer.pos_enc(self.model.cnn(image) * 16)
        encoder = self.model.transformer.transformer.encoder
        for layer in encoder.layers:
            x = layer.norm1(x + attention(layer.self_attn, x, x, x))
            x = layer.norm2(x + layer.linear2(F.relu(layer.linear1(x))))
        return encoder.norm(x)


class Decoder(nn.Module):
    def __init__(self, model):
        super().__init__()
        self.model = model

    def forward(self, tokens, memory):
        x = self.model.transformer.pos_enc(self.model.transformer.embed_tgt(tokens) * 16)
        decoder = self.model.transformer.transformer.decoder
        for layer in decoder.layers:
            x = layer.norm1(x + attention(layer.self_attn, x, x, x, True))
            x = layer.norm2(x + attention(layer.multihead_attn, x, memory, memory))
            x = layer.norm3(x + layer.linear2(F.relu(layer.linear1(x))))
        return self.model.transformer.fc(decoder.norm(x)[-1])
