import React from 'react'
import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { ToastProvider, useToast } from '../context/ToastContext'
import { Modal } from './Modal'
import { ConfirmDialog } from './ConfirmDialog'
import { FieldErrorPopover, PasswordRulesPopover } from './FieldPopover'

const ToastHarness: React.FC = () => {
  const { showToast } = useToast()
  return (
    <div>
      <button
        type="button"
        onClick={() =>
          showToast({
            type: 'success',
            title: 'Saved',
            message: 'Record updated cleanly.',
          })
        }
      >
        Trigger Success
      </button>
      <button
        type="button"
        onClick={() =>
          showToast({
            type: 'error',
            title: 'Failed',
            message: 'Unable to contact server.',
          })
        }
      >
        Trigger Error
      </button>
    </div>
  )
}

describe('Feedback & Modal primitives', () => {
  it('renders success status toast and persistent error alert toast', () => {
    render(
      <ToastProvider>
        <ToastHarness />
      </ToastProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: 'Trigger Success' }))
    expect(screen.getByRole('status')).toHaveTextContent('Record updated cleanly.')

    fireEvent.click(screen.getByRole('button', { name: 'Trigger Error' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Unable to contact server.')

    const dismissBtns = screen.getAllByRole('button', { name: 'Dismiss notification' })
    fireEvent.click(dismissBtns[0])
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('closes Modal on Escape key when preventClose is false', () => {
    const onClose = vi.fn()
    render(
      <Modal isOpen={true} onClose={onClose} title="Sample Dialog">
        <div>Dialog Body</div>
      </Modal>
    )

    expect(screen.getByRole('dialog')).toHaveAttribute('aria-modal', 'true')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('triggers ConfirmDialog confirm and cancel callbacks', () => {
    const onConfirm = vi.fn()
    const onCancel = vi.fn()
    render(
      <ConfirmDialog
        isOpen={true}
        title="Revoke Delegation?"
        message="This removes approval authority."
        confirmLabel="Revoke Now"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onCancel).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: 'Revoke Now' }))
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })

  it('renders FieldErrorPopover and PasswordRulesPopover without layout blocking', () => {
    render(
      <div className="relative">
        <FieldErrorPopover id="email-err" message="Please enter a valid email address." />
        <PasswordRulesPopover visible={true} value="short" />
      </div>
    )

    expect(screen.getByRole('alert')).toHaveTextContent('Please enter a valid email address.')
    expect(screen.getByRole('status')).toHaveTextContent('At least 8 characters long')
  })
})
