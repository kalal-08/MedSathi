const codes = {
  400: 'bad_request',
  401: 'unauthorized',
  403: 'forbidden',
  404: 'not_found',
  409: 'conflict',
  500: 'internal',
  502: 'upstream',
} as const;

export class ApiError extends Error {
  readonly code: string;
  constructor(readonly status: keyof typeof codes, message: string) {
    super(message);
    this.code = codes[status];
  }
}
