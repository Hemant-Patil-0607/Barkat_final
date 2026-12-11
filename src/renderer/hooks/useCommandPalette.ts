import { useState, useCallback, useEffect } from 'react'

export const useCommandPalette = () => {
  const [open, setOpen] = useState(false)

  const openPalette = useCallback(() => setOpen(true), [])
  const closePalette = useCallback(() => setOpen(false), [])
  const togglePalette = useCallback(() => setOpen((prev) => !prev), [])

  // Global keyboard shortcut: Cmd/Ctrl + K
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const isMac = navigator.platform.toUpperCase().indexOf('MAC') >= 0
      const modifierPressed = isMac ? e.metaKey : e.ctrlKey

      if (modifierPressed && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        togglePalette()
      }

      // Also support Cmd/Ctrl + / for shortcuts help
      if (modifierPressed && e.key === '/') {
        e.preventDefault()
        togglePalette()
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [togglePalette])

  return { open, openPalette, closePalette, close: closePalette, togglePalette }
}

export default useCommandPalette