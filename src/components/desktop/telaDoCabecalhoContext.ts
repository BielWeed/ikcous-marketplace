import type { View } from "@/types";
import { createContext } from "react";

export const TelaDoCabecalhoContext = createContext<View | null>(null);
