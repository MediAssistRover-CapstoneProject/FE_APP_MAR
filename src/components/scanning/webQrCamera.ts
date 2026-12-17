type QrCameraEvents = {
  onReady: () => void;
  onScan: (data: string) => void;
  onError: (message: string) => void;
};

function cameraError(error: unknown) {
  switch ((error as { name?: string })?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Chưa được phép dùng camera. Trong cài đặt trang web, chọn Camera → Cho phép rồi quét lại.';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'Không tìm thấy camera. Chọn “Hiện mã QR” để robot quét mã trên điện thoại.';
    case 'NotReadableError':
    case 'AbortError':
      return 'Không mở được camera. Đóng ứng dụng khác đang dùng camera rồi quét lại.';
    default:
      return 'Chưa mở được camera. Thử lại hoặc chọn “Hiện mã QR” để robot quét.';
  }
}

/** Keep frames on the device. The caller still verifies the decoded proof with the server. */
export function startWebQrCamera(video: HTMLVideoElement, events: QrCameraEvents): () => void {
  let stopped = false;
  let stream: MediaStream | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let startup: ReturnType<typeof setTimeout> | undefined;
  let firstFrame = false;
  let lastTime = -1;
  let lastFrameAt = 0;

  function stop() {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    clearTimeout(startup);
    document.removeEventListener('visibilitychange', visibilityChanged);
    window.removeEventListener('pagehide', interrupted);
    video.removeEventListener('error', interrupted);
    for (const track of stream?.getTracks() ?? []) {
      track.removeEventListener('ended', interrupted);
      track.stop();
    }
    video.srcObject = null;
  }

  function fail(message: string) {
    if (stopped) return;
    stop();
    events.onError(message);
  }

  function interrupted() {
    fail('Camera đã dừng. Nhấn “Quét lại” khi bạn sẵn sàng.');
  }
  function visibilityChanged() {
    if (document.hidden) interrupted();
  }

  async function start() {
    if (document.hidden) return interrupted();
    if (window.isSecureContext === false) {
      return fail('Hãy mở trang bằng HTTPS để dùng camera hoặc chọn “Hiện mã QR”.');
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      return fail('Trình duyệt này chưa hỗ trợ camera. Mở trang trong Safari hoặc Chrome, hoặc chọn “Hiện mã QR”.');
    }
    document.addEventListener('visibilitychange', visibilityChanged);
    window.addEventListener('pagehide', interrupted);
    video.addEventListener('error', interrupted);
    startup = setTimeout(() => fail('Chưa nhận được hình ảnh. Kiểm tra quyền camera rồi quét lại.'), 25_000);
    const opened = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
    });
    // Permission may resolve after the user switched tabs, dismissed or retried.
    if (stopped) {
      opened.getTracks().forEach(track => track.stop());
      return;
    }
    stream = opened;
    for (const track of stream.getVideoTracks()) track.addEventListener('ended', interrupted);
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    try {
      await video.play();
    } catch {
      return fail('Trình duyệt đã dừng hình ảnh. Nhấn “Quét lại” để mở camera.');
    }
    if (stopped) return;

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return fail('Không đọc được hình ảnh. Vui lòng chọn “Hiện mã QR”.');
    // A bundled decoder avoids the WASM CDN, BarcodeDetector and createImageBitmap on iPhone.
    const decoder = await import('jsqr').catch(() => null);
    if (stopped) return;
    if (!decoder) return fail('Không tải được trình quét. Kiểm tra mạng rồi quét lại.');

    const scan = () => {
      if (stopped) return;
      if (document.hidden) return interrupted();
      const { videoWidth: width, videoHeight: height } = video;
      if (video.readyState >= 2 && width && height && !video.paused && video.currentTime !== lastTime) {
        lastTime = video.currentTime;
        lastFrameAt = Date.now();
        if (!firstFrame) {
          clearTimeout(startup);
          firstFrame = true;
          events.onReady();
        }
        // The preview is square and object-fit: cover. Decode only that visible region.
        const side = Math.min(width, height);
        const size = Math.min(640, side);
        if (canvas.width !== size || canvas.height !== size) canvas.width = canvas.height = size;
        let data: string | undefined;
        try {
          ctx.drawImage(video, (width - side) / 2, (height - side) / 2, side, side, 0, 0, size, size);
          data = decoder.default(ctx.getImageData(0, 0, size, size).data, size, size)?.data;
        } catch {
          return fail('Chưa đọc được mã. Quét lại hoặc chọn “Hiện mã QR”.');
        }
        if (data) {
          stop();
          events.onScan(data);
          return;
        }
      } else if (firstFrame && (video.paused || Date.now() - lastFrameAt > 6000)) {
        return interrupted();
      }
      timer = setTimeout(scan, 200);
    };
    scan();
  }
  void start().catch(err => fail(cameraError(err)));
  return stop;
}
