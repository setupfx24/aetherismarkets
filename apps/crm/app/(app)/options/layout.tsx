import { redirect } from "next/navigation";

// Aetheris Markets is CFD-only: options trading is removed, so the options page goes to the dashboard.
export default function OptionsRemoved(): never {
  redirect("/");
}
