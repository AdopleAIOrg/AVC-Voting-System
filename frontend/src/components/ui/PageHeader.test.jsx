// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import PageHeader from './PageHeader.jsx'

afterEach(cleanup)

describe('PageHeader', () => {
  it('provides a page heading, context, and an accessible action', () => {
    render(
      <PageHeader
        eyebrow="Election administration"
        title="Election"
        description="Review setup before voting starts."
        actions={<button type="button">Create election</button>}
      />
    )

    expect(
      screen.getByRole('heading', { level: 1, name: 'Election' })
    ).toBeInTheDocument()
    expect(screen.getByText('Election administration')).toBeInTheDocument()
    expect(
      screen.getByText('Review setup before voting starts.')
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Create election' })
    ).toBeInTheDocument()
  })

  it('does not introduce an empty heading for action-only use', () => {
    render(<PageHeader actions={<button type="button">Export</button>} />)

    expect(screen.queryByRole('heading')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Export' })).toBeInTheDocument()
  })
})
