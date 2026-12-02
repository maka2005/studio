import { useMarketingCopy } from '../data/copy';
import { useDocumentMeta } from '../hooks/useDocumentMeta';
import { FeatureDetail } from '../components/features/FeatureDetail';
import { FinalCta } from '../components/home/FinalCta';
import { Button } from '../components/ui/Button';
import { Section } from '../components/ui/Section';
import './FeaturesPage.scss';

export function FeaturesPage() {
  const copy = useMarketingCopy();
  useDocumentMeta(copy.seo.features);

  return (
    <>
      <header className="page-intro">
        <div className="container">
          <h1>{copy.sections.featuresIntro.title}</h1>
          <p>{copy.sections.featuresIntro.text}</p>
          <div className="features-page__preview-note">
            <p>{copy.sections.featuresIntro.previewNote}</p>
            <div>
              <span>{copy.sections.featuresIntro.previewCta}</span>
              <Button to="/contact?type=demo">{copy.ui.contactForm.buttons.demo}</Button>
            </div>
          </div>
        </div>
      </header>

      <Section>
        {copy.features.map((feature, index) => (
          <FeatureDetail key={feature.id} feature={feature} index={index} />
        ))}
      </Section>

      <FinalCta />
    </>
  );
}
