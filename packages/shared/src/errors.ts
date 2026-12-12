export class AppError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "AppError";
    this.status = status;
  }
}

export function errorResponse(error: unknown): Response {
  if (error instanceof AppError) {
    return Response.json({ detail: error.message }, { status: error.status });
  }
  return Response.json({ detail: "服务暂时不可用，请稍后重试。" }, { status: 500 });
}
