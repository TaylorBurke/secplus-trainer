import type { ReadBlock } from '../lib/content'

/** Text with `**bold**` spans (the only inline formatting reads use). */
export function RichText({ text }: { text: string }) {
  const parts = text.split('**')
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <strong key={i} className="font-semibold text-text">
            {part}
          </strong>
        ) : (
          part
        ),
      )}
    </>
  )
}

function Block({ block }: { block: ReadBlock }) {
  switch (block.type) {
    case 'heading':
      return <h2 className="mt-2 text-xl font-semibold">{block.text}</h2>
    case 'paragraph':
      return (
        <p>
          <RichText text={block.text} />
        </p>
      )
    case 'list': {
      const Tag = block.ordered ? 'ol' : 'ul'
      return (
        <Tag className={`flex flex-col gap-1 pl-6 ${block.ordered ? 'list-decimal' : 'list-disc'}`}>
          {block.items.map((item, i) => (
            <li key={i}>
              <RichText text={item} />
            </li>
          ))}
        </Tag>
      )
    }
    case 'callout':
      return (
        <aside className="rounded-md border-l-4 border-accent bg-surface-raised px-4 py-3">
          <p className="text-xs font-semibold tracking-wide text-accent uppercase">{block.label}</p>
          <p className="mt-1">
            <RichText text={block.text} />
          </p>
        </aside>
      )
  }
}

/** A read's body, sized for comfortable reading. */
export function ReadBody({ body }: { body: readonly ReadBlock[] }) {
  return (
    <div className="flex flex-col gap-4 text-base leading-relaxed text-text [overflow-wrap:anywhere] md:text-lg">
      {body.map((block, i) => (
        <Block key={i} block={block} />
      ))}
    </div>
  )
}
