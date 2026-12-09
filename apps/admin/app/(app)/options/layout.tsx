import { redirect } from "next/navigation";

// Aetheris Markets is CFD-only: options trading is removed, so every Back Office options page goes to the overview.
export default function OptionsRemoved(): never {
  redirect("/");
}
