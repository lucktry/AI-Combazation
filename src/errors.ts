export class ValidationError extends Error {
  readonly statusCode: number;
  readonly code?: string;
  constructor(message: string, statusCode = 400, code?: string) {
    super(message);
    this.name = 'ValidationError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export class StaleRunStateError extends ValidationError {
  constructor(message = '任务状态已被其他并发操作更新，已拒绝过期覆盖', code = 'stale_run_state') {
    super(message, 409, code);
    this.name = 'StaleRunStateError';
  }
}
