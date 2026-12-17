"use client"

import { createContext, useContext, useEffect, useState, type ReactNode } from "react"
import { createBrowserStorageAdapter } from "@/domain/storageAdapter"

export type Theme = "light" | "dark"
const ThemeContext = createContext({ theme: "light" as Theme, toggleTheme: () => {} })

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>("light")
  useEffect(() => {
    const saved = createBrowserStorageAdapter().getItem("vellum:theme")
    const init: Theme = saved === "dark" || saved === "light" ? saved : window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"
    setTheme(init)
    document.documentElement.classList.toggle("dark", init === "dark")
  }, [])
  const toggleTheme = () => setTheme((prev) => {
    const next: Theme = prev === "light" ? "dark" : "light"
    document.documentElement.classList.toggle("dark", next === "dark")
    createBrowserStorageAdapter().setItem("vellum:theme", next)
    return next
  })
  return <ThemeContext.Provider value={{ theme, toggleTheme }}>{children}</ThemeContext.Provider>
}

export const useTheme = () => useContext(ThemeContext)
