import BookingSection from "./BookingSection";
import ContactSection from "./ContactSection";
import Footer from "./Footer";
import Header from "./Header";
import LocationSection from "./LocationSection";
import HeroCarousel from "./HeroCarousel";
import HomeRoomsShowcase from "./HomeRoomsShowcase";
import PropertyGallerySection from "./PropertyGallerySection";
import GuestVoices from "./GuestVoices";
import PublicAnnouncement from "./PublicAnnouncement";
import PublicPhilosophySection from "./PublicPhilosophySection";
import PublicOffersAndFaqs from "./PublicOffersAndFaqs";

const amenities = [
  ["01", "A comfortable stay", "Air-conditioned rooms and considered essentials"],
  ["02", "Room to arrive", "Secure compound parking and ground-floor room options"],
  ["03", "Peaceful spaces", "Open-air balcony terraces and calm spaces to unwind"],
  ["04", "Everyday ease", "Dedicated housekeeping and local host assistance on request"],
];

export default function Home() {
  return (
    <main>
      <PublicAnnouncement />

      <Header currentPath="/" />

      {/* Auto-playing Hero Carousel with Wide Exterior & Common Areas */}
      <HeroCarousel />

      <BookingSection />

      <PublicPhilosophySection />

      {/* Five Room Categories with Auto-playing Carousel & Lightbox */}
      <section className="rooms-section" id="stay">
        <div className="section-heading">
          <div>
            <p className="eyebrow">YOUR SPACE, YOUR PACE</p>
            <h2>Find your <em>place.</em></h2>
          </div>
          <p className="section-aside">
            Five thoughtful room categories.
            <br />
            Four transparent stay packages.
          </p>
        </div>

        <HomeRoomsShowcase />
      </section>

      {/* Dedicated Property Architecture, Grounds & Common Areas Gallery */}
      <PropertyGallerySection />

      <section className="amenities-section">
        <div className="amenities-heading">
          <p className="eyebrow">THE LITTLE THINGS MATTER</p>
          <h2>Comfort, without <em>compromise.</em></h2>
          <p>
            Everything you need for an easy stay, with a few thoughtful extras
            along the way.
          </p>
        </div>

        <div className="amenities-list">
          {amenities.map((amenity) => (
            <div className="amenity-row" key={amenity[0]}>
              <span className="amenity-number">{amenity[0]}</span>
              <h3>{amenity[1]}</h3>
              <p>{amenity[2]}</p>
              <span className="amenity-arrow" aria-hidden="true">↗</span>
            </div>
          ))}
        </div>
      </section>

      <PublicOffersAndFaqs />

      <LocationSection />

      <ContactSection />

      <GuestVoices />

      <Footer currentPath="/" />
    </main>
  );
}
