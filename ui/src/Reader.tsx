import { useEffect, useState } from "react";
import Markdown from "react-markdown";

interface FileView {
  path: string;
  content: string;
  /** Each [[link]] in the file → the memory it points to, or null if nothing matches. */
  links: Record<string, string | null>;
}

const OPEN = "#open:";
const MISSING = "#missing";

/** Turn [[links]] into ordinary markdown links the reader can make clickable. Code is left alone. */
function withLinks(markdown: string, links: FileView["links"]): string {
  return markdown
    .split(/(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`)/g)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part.replace(/\[\[([^\[\]\n]+?)\]\]/g, (_match, inner: string) => {
            const [rawTarget = "", alias] = inner.split("|");
            const target = (rawTarget.split("#")[0] ?? "").trim();
            const label = (alias ?? rawTarget).trim().replace(/([\[\]])/g, "\\$1");
            const resolved = links[target];
            return resolved ? `[${label}](${OPEN}${encodeURIComponent(resolved)})` : `[${label}](${MISSING})`;
          }),
    )
    .join("");
}

interface Props {
  path: string | null;
  /** Changes whenever the memory may have changed, so the reader reloads. */
  version: number;
  onOpen: (path: string) => void;
}

export function Reader({ path, version, onOpen }: Props) {
  const [file, setFile] = useState<FileView | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!path) {
      setFile(null);
      setError(null);
      return;
    }
    let cancelled = false;
    fetch(`/api/file?path=${encodeURIComponent(path)}`)
      .then(async (res) => {
        const body = await res.json();
        if (cancelled) return;
        if (res.ok) {
          setFile(body as FileView);
          setError(null);
        } else {
          setFile(null);
          setError((body as { error?: string }).error ?? "This memory could not be read.");
        }
      })
      .catch(() => {
        if (!cancelled) setError("Firefly is not reachable.");
      });
    return () => {
      cancelled = true;
    };
  }, [path, version]);

  if (!path) return <p className="empty">Click a node on the map, or an entry in the activity log, to read it here.</p>;
  if (error) return <p className="empty">{error}</p>;
  if (!file) return null;

  return (
    <article className="reader">
      <p className="reader-path">{file.path}</p>
      {file.content.trim() === "" ? (
        <p className="empty">This memory is empty.</p>
      ) : (
        <Markdown
          urlTransform={(url) => url}
          components={{
            a({ href, children }) {
              if (href?.startsWith(OPEN)) {
                const target = decodeURIComponent(href.slice(OPEN.length));
                return (
                  <a
                    href={href}
                    className="wikilink"
                    title={target}
                    onClick={(event) => {
                      event.preventDefault();
                      onOpen(target);
                    }}
                  >
                    {children}
                  </a>
                );
              }
              if (href === MISSING) {
                return (
                  <span className="wikilink missing" title="Nothing in memory matches this link">
                    {children}
                  </span>
                );
              }
              return (
                <a href={href} target="_blank" rel="noreferrer noopener">
                  {children}
                </a>
              );
            },
          }}
        >
          {withLinks(file.content, file.links)}
        </Markdown>
      )}
    </article>
  );
}
