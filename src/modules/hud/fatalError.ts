export function showFatalError(error: unknown, message: string): void {
  console.error(error);
  document.body.textContent = message;
}
