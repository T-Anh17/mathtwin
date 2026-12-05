import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ permissions: vi.fn(), system: vi.fn(), native: true }));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => mocks.native } }));
vi.mock('@capacitor/camera', () => ({ Camera: { requestPermissions: mocks.permissions } }));
vi.mock('../src/capture.js', () => ({ captureImage: mocks.system }));
import { CameraPreview, watchCameraLifecycle } from '../src/live-camera.js';

const image = 'data:image/jpeg;base64,AQID';
class FakeTrack extends EventTarget {
  readyState: MediaStreamTrackState = 'live';
  stop = vi.fn(() => { this.readyState = 'ended'; });
  getCapabilities = vi.fn((): { torch?: boolean; width?: { max: number }; height?: { max: number } } => ({}));
  applyConstraints = vi.fn().mockResolvedValue(undefined);
}
function fakeStream() {
  const tracks = [new FakeTrack(), new FakeTrack()];
  const stream = { getTracks: () => tracks, getVideoTracks: () => [tracks[0]!] } as unknown as MediaStream;
  return { tracks, stream };
}
function fakeVideo() {
  return Object.assign(new EventTarget(), { srcObject: null, videoWidth: 4096, videoHeight: 3072,
    play: vi.fn().mockResolvedValue(undefined) }) as unknown as HTMLVideoElement;
}
class FakeDocument extends EventTarget {
  visibilityState = 'visible';
  canvas = { width: 0, height: 0, getContext: vi.fn(() => ({ drawImage: this.draw })), toDataURL: vi.fn(() => image) };
  draw = vi.fn();
  createElement = vi.fn(() => this.canvas);
}
let source: FakeDocument;
let getUserMedia: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.clearAllMocks(); mocks.native = true;
  mocks.permissions.mockResolvedValue({ camera: 'granted' }); mocks.system.mockResolvedValue(image);
  source = new FakeDocument(); getUserMedia = vi.fn();
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
  vi.stubGlobal('document', source); vi.stubGlobal('ImageCapture', undefined);
  vi.stubGlobal('FileReader', class {
    result = image;
    onload: (() => void) | undefined;
    readAsDataURL() { this.onload?.(); }
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('live camera acquisition and fallback', () => {
  it('requests native permission and the rear camera with the largest ideal preview, without audio', async () => {
    const { stream } = fakeStream(); getUserMedia.mockResolvedValue(stream);
    const camera = new CameraPreview(vi.fn()), video = fakeVideo(); await camera.start(video);
    expect(mocks.permissions).toHaveBeenCalledExactlyOnceWith({ permissions: ['camera'] });
    expect(getUserMedia).toHaveBeenCalledExactlyOnceWith({ audio: false, video: {
      facingMode: { ideal: 'environment' }, width: { ideal: 4096 }, height: { ideal: 3072 },
    } });
    expect(video.srcObject).toBe(stream); expect(camera.state).toBe('live'); camera.stop();
  });
  it('does not call the native permissions API on the web', async () => {
    mocks.native = false; getUserMedia.mockResolvedValue(fakeStream().stream);
    const camera = new CameraPreview(vi.fn()); await camera.start(fakeVideo());
    expect(mocks.permissions).not.toHaveBeenCalled(); expect(camera.state).toBe('live'); camera.stop();
  });
  it('requests the maximum supported video dimensions before offering a frame capture', async () => {
    const { stream, tracks } = fakeStream(); getUserMedia.mockResolvedValue(stream);
    tracks[0]!.getCapabilities.mockReturnValue({ width: { max: 7680 }, height: { max: 4320 } });
    const camera = new CameraPreview(vi.fn()); await camera.start(fakeVideo());
    expect(tracks[0]!.applyConstraints).toHaveBeenCalledExactlyOnceWith({ width: { ideal: 7680 }, height: { ideal: 4320 } });
    expect(camera.state).toBe('live'); camera.stop();
  });
  it('keeps the negotiated video frame if the maximum constraints are unavailable', async () => {
    const { stream, tracks } = fakeStream(); getUserMedia.mockResolvedValue(stream);
    tracks[0]!.getCapabilities.mockReturnValue({ width: { max: 7680 }, height: { max: 4320 } });
    tracks[0]!.applyConstraints.mockRejectedValue(new Error('OverconstrainedError'));
    const camera = new CameraPreview(vi.fn()); await camera.start(fakeVideo());
    expect(camera.state).toBe('live'); expect((await camera.capture()).method).toBe('video-frame'); camera.stop();
  });
  it.each(['permission', 'unavailable', 'stream'] as const)('%s failure leaves the shutter using captureImage', async (reason) => {
    if (reason === 'permission') mocks.permissions.mockResolvedValue({ camera: 'denied' });
    if (reason === 'unavailable') vi.stubGlobal('navigator', {});
    if (reason === 'stream') getUserMedia.mockRejectedValue(new Error('NotAllowedError'));
    const camera = new CameraPreview(vi.fn()); await camera.start(fakeVideo());
    expect(camera.state).toBe('fallback'); expect(await camera.capture()).toEqual({ data: image, method: 'system' });
    expect(mocks.system).toHaveBeenCalledOnce();
    if (reason === 'permission') expect(getUserMedia).not.toHaveBeenCalled();
  });
  it('preserves cancellation as aborted for the app to handle silently', async () => {
    getUserMedia.mockRejectedValue(new Error('denied')); mocks.system.mockRejectedValue({ code: 'aborted' });
    const camera = new CameraPreview(vi.fn()); await camera.start(fakeVideo());
    await expect(camera.capture()).rejects.toEqual({ code: 'aborted' });
  });
  it('stops every track if video playback fails', async () => {
    const { stream, tracks } = fakeStream(); getUserMedia.mockResolvedValue(stream);
    const camera = new CameraPreview(vi.fn()), video = fakeVideo(); vi.mocked(video.play).mockRejectedValue(new Error('play'));
    await camera.start(video); expect(camera.state).toBe('fallback'); expect(video.srcObject).toBeNull();
    tracks.forEach((track) => expect(track.stop).toHaveBeenCalledOnce());
  });
  it('falls back and releases all tracks if a track ends unexpectedly', async () => {
    const { stream, tracks } = fakeStream(); getUserMedia.mockResolvedValue(stream);
    const camera = new CameraPreview(vi.fn()); await camera.start(fakeVideo());
    tracks[0]!.dispatchEvent(new Event('ended')); expect(camera.state).toBe('fallback');
    tracks.forEach((track) => expect(track.stop).toHaveBeenCalledOnce());
    expect((await camera.capture()).method).toBe('system');
  });
});

describe('uncropped still capture', () => {
  it('prefers ImageCapture.takePhoto without resizing or drawing the viewfinder frame', async () => {
    const { stream } = fakeStream(); getUserMedia.mockResolvedValue(stream);
    const takePhoto = vi.fn().mockResolvedValue(new Blob(['full resolution'], { type: 'image/jpeg' }));
    const construct = vi.fn();
    vi.stubGlobal('ImageCapture', class { constructor(track: MediaStreamTrack) { construct(track); } takePhoto = takePhoto; });
    const camera = new CameraPreview(vi.fn()); await camera.start(fakeVideo());
    expect(await camera.capture()).toEqual({ data: image, method: 'image-capture' });
    expect(construct).toHaveBeenCalledWith(stream.getVideoTracks()[0]); expect(takePhoto).toHaveBeenCalledOnce();
    expect(source.createElement).not.toHaveBeenCalled(); expect(mocks.system).not.toHaveBeenCalled(); camera.stop();
  });
  it.each([false, true])('uses the complete native video frame when ImageCapture is absent or fails (%s)', async (fails) => {
    getUserMedia.mockResolvedValue(fakeStream().stream);
    if (fails) vi.stubGlobal('ImageCapture', class { takePhoto() { return Promise.reject(new Error('unsupported')); } });
    const camera = new CameraPreview(vi.fn()), video = fakeVideo(); await camera.start(video);
    const dimensions: number[][] = [];
    source.draw.mockImplementation(() => dimensions.push([source.canvas.width, source.canvas.height]));
    expect(await camera.capture()).toEqual({ data: image, method: 'video-frame' });
    expect(dimensions).toEqual([[4096, 3072]]); expect(source.draw).toHaveBeenCalledExactlyOnceWith(video, 0, 0);
    expect(source.canvas.toDataURL).toHaveBeenCalledWith('image/jpeg', 0.95);
    expect(source.canvas.width).toBe(0); expect(source.canvas.height).toBe(0); camera.stop();
  });
  it('falls back to the system still when a usable video frame cannot be obtained', async () => {
    const { stream, tracks } = fakeStream(); getUserMedia.mockResolvedValue(stream);
    const camera = new CameraPreview(vi.fn()), video = fakeVideo(); await camera.start(video);
    Object.defineProperty(video, 'videoWidth', { value: 0 });
    expect((await camera.capture()).method).toBe('system');
    tracks.forEach((track) => expect(track.stop).toHaveBeenCalledOnce());
  });
});

describe('camera lifecycle and torch', () => {
  it.each(['history', 'settings', 'manual', 'photo session'])('stops every track on unmount for %s', async () => {
    const { stream, tracks } = fakeStream(); getUserMedia.mockResolvedValue(stream);
    const camera = new CameraPreview(vi.fn()), video = fakeVideo();
    const unmount = watchCameraLifecycle(camera, video, source as unknown as Document);
    await vi.waitFor(() => expect(camera.state).toBe('live')); unmount();
    tracks.forEach((track) => expect(track.stop).toHaveBeenCalledOnce()); expect(video.srcObject).toBeNull();
    source.dispatchEvent(new Event('resume')); source.dispatchEvent(new Event('visibilitychange'));
    expect(getUserMedia).toHaveBeenCalledOnce();
  });
  it('stops on background and native pause, restarts once only when both are foreground again', async () => {
    const first = fakeStream(), second = fakeStream(); getUserMedia.mockResolvedValueOnce(first.stream).mockResolvedValueOnce(second.stream);
    const camera = new CameraPreview(vi.fn());
    const unmount = watchCameraLifecycle(camera, fakeVideo(), source as unknown as Document);
    await vi.waitFor(() => expect(camera.state).toBe('live'));
    source.visibilityState = 'hidden'; source.dispatchEvent(new Event('visibilitychange')); source.dispatchEvent(new Event('pause'));
    first.tracks.forEach((track) => expect(track.stop).toHaveBeenCalledOnce());
    source.visibilityState = 'visible'; source.dispatchEvent(new Event('visibilitychange')); expect(getUserMedia).toHaveBeenCalledOnce();
    source.dispatchEvent(new Event('resume')); source.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => expect(camera.state).toBe('live')); expect(getUserMedia).toHaveBeenCalledTimes(2);
    unmount(); second.tracks.forEach((track) => expect(track.stop).toHaveBeenCalledOnce());
  });
  it('also stops on native pause when document visibility has not changed', async () => {
    const { stream, tracks } = fakeStream(); getUserMedia.mockResolvedValue(stream);
    const camera = new CameraPreview(vi.fn()); const unmount = watchCameraLifecycle(camera, fakeVideo(), source as unknown as Document);
    await vi.waitFor(() => expect(camera.state).toBe('live')); source.dispatchEvent(new Event('pause'));
    tracks.forEach((track) => expect(track.stop).toHaveBeenCalledOnce()); unmount();
  });
  it('never requests camera access if initially hidden', () => {
    source.visibilityState = 'hidden';
    const unmount = watchCameraLifecycle(new CameraPreview(vi.fn()), fakeVideo(), source as unknown as Document);
    expect(getUserMedia).not.toHaveBeenCalled(); expect(mocks.permissions).not.toHaveBeenCalled(); unmount();
  });
  it('stops a stream that resolves after leaving the camera', async () => {
    const { stream, tracks } = fakeStream(); let resolveStream: (stream: MediaStream) => void = () => {};
    const pending = new Promise<MediaStream>((resolve) => { resolveStream = resolve; });
    const camera = new CameraPreview(vi.fn(), () => pending), video = fakeVideo();
    const starting = camera.start(video); camera.stop(); resolveStream(stream); await starting;
    tracks.forEach((track) => expect(track.stop).toHaveBeenCalledOnce()); expect(video.srcObject).toBeNull();
  });
  it('does not start getUserMedia if native permission resolves after leaving the screen', async () => {
    let grant: (value: { camera: string }) => void = () => {};
    mocks.permissions.mockReturnValue(new Promise((resolve) => { grant = resolve; }));
    const camera = new CameraPreview(vi.fn()); const starting = camera.start(fakeVideo());
    camera.stop(); grant({ camera: 'granted' }); await starting;
    expect(getUserMedia).not.toHaveBeenCalled(); expect(camera.state).toBe('paused');
  });
  it('does not let an older request replace the current stream', async () => {
    const older = fakeStream(), newer = fakeStream(); let resolveStream: (stream: MediaStream) => void = () => {};
    const pending = new Promise<MediaStream>((resolve) => { resolveStream = resolve; });
    const request = vi.fn().mockReturnValueOnce(pending).mockResolvedValueOnce(newer.stream);
    const camera = new CameraPreview(vi.fn(), request), video = fakeVideo();
    const starting = camera.start(video); await camera.start(video); resolveStream(older.stream); await starting;
    expect(video.srcObject).toBe(newer.stream); expect(camera.state).toBe('live');
    older.tracks.forEach((track) => expect(track.stop).toHaveBeenCalledOnce()); camera.stop();
  });
  it('offers torch only for a supporting live track and applies the requested state', async () => {
    const { stream, tracks } = fakeStream(); getUserMedia.mockResolvedValue(stream);
    const camera = new CameraPreview(vi.fn()); await camera.start(fakeVideo());
    expect(camera.hasTorch).toBe(false); await camera.setTorch(true); expect(tracks[0]!.applyConstraints).not.toHaveBeenCalled();
    tracks[0]!.getCapabilities.mockReturnValue({ torch: true }); expect(camera.hasTorch).toBe(true);
    await camera.setTorch(true); await camera.setTorch(false);
    expect(tracks[0]!.applyConstraints.mock.calls).toEqual([[{ advanced: [{ torch: true }] }], [{ advanced: [{ torch: false }] }]]);
    camera.stop(); expect(camera.hasTorch).toBe(false);
  });
});
