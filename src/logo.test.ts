import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** The shapes and gradient stops in a file, written one way whether they come from SVG or React. */
function shapes(file: string): string[] {
  const text = fs.readFileSync(path.join(root, file), "utf8");
  return [...text.matchAll(/<(stop|circle|path|ellipse)\s([^>]*?)\s*\/>/g)].map(([, tag, attributes]) => {
    const parts = [...attributes!.matchAll(/([\w-]+)="([^"]*)"/g)]
      .map(([, name, value]) => [name!.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`), value!] as const)
      .filter(([name]) => name !== "class-name")
      .map(([name, value]) => `${name}=${value.replace(/^0\./, ".").replace(/url\(.*\)/, "url")}`);
    return [tag, ...parts.sort()].join(" ");
  });
}

const logo = shapes("docs/logos/firefly.svg");

test("the logo has all its parts", () => {
  expect(logo).toHaveLength(8);
});

test.each(["docs/favicon.svg", "ui/public/favicon.svg", "app/icons/app.svg", "ui/src/Logo.tsx"])("%s is the logo", (file) => {
  expect(shapes(file)).toEqual(logo);
});

test.each(fs.readdirSync(path.join(root, "docs")).filter((f) => f.endsWith(".html")))("the header of docs/%s has the logo", (page) => {
  expect(shapes(`docs/${page}`).slice(0, logo.length)).toEqual(logo);
});
