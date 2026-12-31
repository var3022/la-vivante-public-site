import type { Metadata } from "next";
import { PublicContentPage } from "../../lib/cms/PublicContentPage";
import Header from "../Header";
import Footer from "../Footer";
import RoomsExplorer from "./RoomsExplorer";

export const instant = false;

export const metadata: Metadata = {
  title: "Rooms & Family Stays | La Vivante Homestay, Coimbatore",
  description:
    "Explore private rooms and family accommodation at La Vivante Homestay, Ramanathapuram, Coimbatore. Compare AC and breakfast packages, room photos and tariffs.",
  alternates: {
    canonical: "/rooms",
  },
};

export default function RoomsPage() {
  return (
    <PublicContentPage>
    <main className="min-h-screen bg-[#f8f6f0] text-[#263c32]">
      <Header currentPath="/rooms" />
      <RoomsExplorer />
      <Footer currentPath="/rooms" />
    </main>
    </PublicContentPage>
  );
}
