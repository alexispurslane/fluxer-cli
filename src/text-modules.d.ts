// Bun imports a Markdown file with `with { type: "text" }` as its text.
declare module "*.md" {
  const text: string;
  export default text;
}
