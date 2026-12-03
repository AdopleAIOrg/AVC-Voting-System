export default function PageHeader({ eyebrow, title, description, actions }) {
  if (!eyebrow && !title && !description && !actions) return null

  return (
    <header className="page-header">
      {eyebrow || title || description ? (
        <div className="page-header-content">
          {eyebrow ? <p className="page-header-eyebrow">{eyebrow}</p> : null}
          {title ? <h1>{title}</h1> : null}
          {description ? (
            <p className="page-header-description">{description}</p>
          ) : null}
        </div>
      ) : null}
      {actions ? <div className="page-header-actions">{actions}</div> : null}
    </header>
  )
}
