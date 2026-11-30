export class ApiError extends Error {
  constructor(message: string, public status = 400, public code = 'BAD_REQUEST') { super(message); this.name = 'ApiError'; }
}
