/** jsdom lacks Blob.text(), which the import pipeline awaits. */
export function makeFile(
  name: string,
  contents: string,
  type = "text/plain",
): File {
  const file = new File([contents], name, { type });
  Object.defineProperty(file, "text", {
    value: () => Promise.resolve(contents),
  });
  return file;
}
