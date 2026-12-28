// Type shim so the repo typecheck (tsc without Deno) accepts the Deno npm: specifier.
declare module 'npm:@supabase/supabase-js@2' {
  export function createClient(...args: unknown[]): any;
}

declare const Deno: {
  serve(handler: (req: Request) => Response | Promise<Response>): void;
  env: { get(name: string): string | undefined };
};
