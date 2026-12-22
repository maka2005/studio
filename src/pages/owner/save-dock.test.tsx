import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { useOwnerSaveAction } from './save-dock.context'
import { OwnerSaveDockProvider } from './save-dock'

function ExampleEditor() {
  const [dirty, setDirty] = useState(false)
  useOwnerSaveAction('example', 'Настройки', dirty, false, () => setDirty(false))
  return <button onClick={() => setDirty(true)}>Изменить</button>
}

function DraftEditor() {
  const [value, setValue] = useState('Исходное значение')
  useOwnerSaveAction('draft-example', 'Черновик', value !== 'Исходное значение', false, () => setValue('Исходное значение'), value, setValue)
  return <input aria-label="Значение черновика" value={value} onChange={(event) => setValue(event.target.value)} />
}

describe('OwnerSaveDockProvider', () => {
  it('shows a fixed save action only after changes and clears it after save', async () => {
    render(<OwnerSaveDockProvider><ExampleEditor /></OwnerSaveDockProvider>)
    expect(screen.queryByRole('button', { name: 'Сохранить' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Изменить' }))
    expect(screen.getByRole('complementary', { name: 'Несохранённые изменения' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }))
    await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Несохранённые изменения' })).toBeNull())
  })

  it('keeps a draft across section unmounts and warns before closing', async () => {
    window.localStorage.removeItem('renvio-owner-draft:draft-example')
    const view = render(<OwnerSaveDockProvider><DraftEditor /></OwnerSaveDockProvider>)
    fireEvent.change(screen.getByRole('textbox', { name: 'Значение черновика' }), { target: { value: 'Мои изменения' } })
    await waitFor(() => expect(window.localStorage.getItem('renvio-owner-draft:draft-example')).toBe('Мои изменения'))
    const event = new Event('beforeunload', { cancelable: true })
    expect(window.dispatchEvent(event)).toBe(false)

    view.rerender(<OwnerSaveDockProvider>{null}</OwnerSaveDockProvider>)
    view.rerender(<OwnerSaveDockProvider><DraftEditor /></OwnerSaveDockProvider>)
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Значение черновика' })).toHaveProperty('value', 'Мои изменения'))
  })
})
