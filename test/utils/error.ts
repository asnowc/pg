export function getRejectError(promise: Promise<unknown>): Promise<Error> {
  return promise.then(
    () => {
      throw new Error("Expected promise to reject");
    },
    (e: unknown) => {
      if (e instanceof Error) return e;
      throw new Error("Expected promise to reject with an Error");
    },
  ) as Promise<Error>;
}
