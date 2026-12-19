import type { DeliveryResponse } from '../../api/modules/delivery.api';
import type { JobResponse, JobCloseState } from '../../api/types';

export interface CancellationSnapshot {
  job: JobResponse;
  delivery?: DeliveryResponse;
}

const sameId = (a?: string | null, b?: string | null) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

// Presentation gate for the requested sender action. BE remains the authorization authority.
export function ownsDelivery(snapshot: CancellationSnapshot, accountId?: string): boolean {
  const delivery = snapshot.delivery;
  if (!delivery || delivery.request.requestType !== 'DELIVERY' ||
      !sameId(snapshot.job.serviceRequestId, delivery.request.serviceRequestId)) return false;
  return sameId(accountId, delivery.request.requestedByAccountId) ||
    sameId(accountId, delivery.expectedSenderAccountId) || sameId(accountId, delivery.senderAccountId);
}

export function canCancelDelivery(snapshot: CancellationSnapshot, accountId?: string): boolean {
  return ownsDelivery(snapshot, accountId) &&
    ['QUEUED', 'ACCEPTED', 'RUNNING', 'SUSPENDING', 'SUSPENDED'].includes(snapshot.job.status) &&
    !needsCloseStatus(snapshot.job) &&
    !['COMPLETED', 'FAILED', 'CANCELLED', 'RECOVERY_REQUIRED'].includes(snapshot.delivery!.request.status);
}

export function cancellationReason(value: string): string {
  const reason = value.trim();
  if (!reason || reason.length > 1000) throw new Error('Nhập lý do hủy từ 1 đến 1.000 ký tự.');
  return reason;
}

export function needsCloseStatus(job: JobResponse): boolean {
  return Boolean(job.cancelRequestedAt || job.stopRequestedAt || job.stopStatus === 'PENDING' ||
    job.stopStatus === 'RECOVERY_REQUIRED' || ['CANCELLED', 'RECOVERY_REQUIRED', 'FAILED'].includes(job.status));
}

export function describeJobClose(state: JobCloseState): { title: string; detail: string } {
  if (state.closed) {
    return {
      title: state.cargoStatus === 'RECOVERED' ? 'Đã thu hồi hàng và đóng nhiệm vụ' : 'Nhiệm vụ đã đóng',
      detail: state.jobStatus === 'CANCELLED' ? 'Máy chủ đã xác nhận hủy.' :
        state.jobStatus === 'SUCCEEDED' ? 'Nhiệm vụ đã hoàn thành.' : 'Nhiệm vụ kết thúc với lỗi.',
    };
  }
  if (state.nextAction === 'WAIT_STOP' || state.motionStatus === 'STOPPING' || state.stopStatus === 'PENDING') {
    return { title: 'Đang chờ robot dừng', detail: 'Chưa xác nhận dừng. Hãy chờ trước khi thao tác với thùng hàng.' };
  }
  if (state.nextAction === 'WAIT_PI') {
    return { title: 'Đang chờ robot phản hồi', detail: 'Chưa đủ thông tin để xác nhận thu hồi. Hệ thống sẽ tự cập nhật.' };
  }
  if (state.nextAction === 'REVIEW_OPERATION' || state.mqttPending) {
    return { title: 'Cần kiểm tra robot', detail: 'Lệnh trước chưa được xác minh. Liên hệ điều phối viên và chờ cập nhật.' };
  }
  if (state.nextAction === 'CONFIRM_CARGO_RECOVERY' && state.motionStatus === 'STOPPED' &&
      state.cargoStatus === 'WAITING_STAFF') {
    return { title: 'Robot đã dừng · Chờ thu hồi', detail: 'Chỉ xác nhận sau khi trực tiếp kiểm tra đúng robot và thùng hàng.' };
  }
  return { title: 'Nhiệm vụ chưa đóng', detail: state.cargoStatus === 'LOADED'
    ? 'Hàng vẫn đang trên robot. Chờ trạng thái tiếp theo.' : 'Đang chờ máy chủ cập nhật.' };
}

export function cancellationMessage(snapshot: CancellationSnapshot): string {
  const { job, delivery } = snapshot;
  if (job.status === 'RECOVERY_REQUIRED' || String(delivery?.request.status) === 'RECOVERY_REQUIRED') {
    return 'Cần nhân viên điều phối kiểm tra robot và hàng trong thùng. Chưa xác nhận robot đã dừng an toàn.';
  }
  if (job.status === 'CANCELLED') return 'Đã ghi nhận hủy nhiệm vụ. Nếu còn hàng trong thùng, liên hệ người điều phối để thu hồi sau khi xác nhận robot đã dừng.';
  if (job.status === 'SUCCEEDED') return 'Nhiệm vụ đã hoàn tất, không thể hủy.';
  if (job.status === 'FAILED') return 'Nhiệm vụ đã kết thúc với lỗi. Hãy kiểm tra trạng thái robot trước khi xử lý hàng.';
  if (job.status === 'QUEUED') {
    return 'Đã gửi yêu cầu hủy đơn trong hàng đợi. Đang chờ hệ thống cập nhật trạng thái; chưa xác nhận robot đã dừng.';
  }
  return 'Đã gửi yêu cầu hủy, chưa xác nhận robot đã dừng. Vui lòng chờ cập nhật.';
}

export async function requestDeliveryCancellation(options: {
  jobId: string;
  accountId: string;
  reason: string;
  stillCurrent: () => boolean;
  loadLatest: (jobId: string) => Promise<CancellationSnapshot>;
  cancelJob: (jobId: string, reason: string, stillCurrent: () => boolean) => Promise<JobCloseState>;
}): Promise<JobCloseState | JobResponse> {
  const reason = cancellationReason(options.reason);
  if (!options.stillCurrent()) throw new Error('Tài khoản hoặc nhiệm vụ đã thay đổi.');
  const latest = await options.loadLatest(options.jobId);
  if (!options.stillCurrent()) throw new Error('Tài khoản hoặc nhiệm vụ đã thay đổi.');
  if (!sameId(latest.job.jobId, options.jobId) || !ownsDelivery(latest, options.accountId)) {
    throw new Error('Chỉ người tạo hoặc người gửi của giao hàng này được dùng thao tác hủy.');
  }
  // A previous POST may have succeeded even when its response was lost.
  if (latest.job.cancelRequestedAt || latest.job.status === 'CANCELLED') return latest.job;
  if (!canCancelDelivery(latest, options.accountId)) {
    throw new Error('Nhiệm vụ đã kết thúc hoặc cần điều phối xử lý; không thể gửi lệnh hủy mới.');
  }
  const result = await options.cancelJob(options.jobId, reason, options.stillCurrent);
  if (!sameId(result.jobId, options.jobId)) throw new Error('Kết quả thuộc nhiệm vụ khác. Hãy làm mới trạng thái.');
  return result;
}
