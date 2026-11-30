interface PageHeaderProps {
  title: string
  subtitle?: string
  actions?: React.ReactNode
}

function PageHeader({ title, subtitle, actions }: PageHeaderProps) {
  return (
    <header className="page-header">
      <div>
        <h1 className="page-header-title">{title}</h1>
        {subtitle && <p className="page-header-subtitle">{subtitle}</p>}
      </div>
      {actions && (
        <div style={{ display: 'flex', gap: 12, flexShrink: 0, flexWrap: 'wrap' }}>{actions}</div>
      )}
    </header>
  )
}

export default PageHeader
