import { describe, it, expect } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { PrivacyNoticeLink } from './PrivacyNoticeLink'

describe('PrivacyNoticeLink', () => {
  it('renders a compact one-line trigger and opens the full RA No. 10173 notice modal on click', () => {
    render(<PrivacyNoticeLink />)

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    const linkBtn = screen.getByRole('button', { name: /RA No\. 10173/i })
    fireEvent.click(linkBtn)

    const dialog = screen.getByRole('dialog')
    expect(dialog).toBeInTheDocument()
    expect(dialog).toHaveTextContent(/Data Privacy Act of 2012/i)
    expect(dialog).toHaveTextContent(/Row-Level Security/i)

    fireEvent.click(screen.getByRole('button', { name: /Close privacy notice/i }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})
