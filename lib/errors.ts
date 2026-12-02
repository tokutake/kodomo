export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}
export const bad = (m: string) => new HttpError(400, m);
export const forbidden = (m = "権限がありません") => new HttpError(403, m);
export const notFound = (m = "見つかりません") => new HttpError(404, m);
export const conflict = (m: string) => new HttpError(409, m);
