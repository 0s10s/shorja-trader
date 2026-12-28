export class GameError extends Error {
  readonly code: string;

  constructor(code: string, message?: string) {
    super(message ?? code);
    this.name = 'GameError';
    this.code = code;
  }
}

export function fail(code: string, message?: string): never {
  throw new GameError(code, message);
}
