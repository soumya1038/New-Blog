import React from 'react';
import { Check, Lock, Save } from 'lucide-react';

/**
 * Section 8 — Settings (Spec §3 & §8.7)
 * - Store profile, bio, Brand Story, public location, social links
 * - Category-level Notification Preferences:
 *   Mandatory operational categories render as Always On with NO toggle control.
 */
export default function SellerSettingsSection({
  settings,
  setSettings,
  notificationCategories = [],
  storeNameRef,
  saving = false,
  saveMessage = null,
  onSave,
}) {
  const mandatoryCategories = notificationCategories.filter((c) => c.mandatory);
  const optionalCategories = notificationCategories.filter((c) => !c.mandatory);

  const toggleOptionalPref = (categoryId) => {
    setSettings((prev) => {
      const currentPrefs = prev?.notificationPreferences || {};
      const currentVal = currentPrefs[categoryId] ?? true;
      return {
        ...prev,
        notificationPreferences: {
          ...currentPrefs,
          [categoryId]: !currentVal,
        },
      };
    });
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h1 className="sd-display text-2xl font-semibold">Settings</h1>
        <p className="text-sm mt-1" style={{ color: 'var(--sd-text-secondary)' }}>
          Manage your public storefront identity, Brand Story, and notification categories.
        </p>
      </div>

      {saveMessage && (
        <div
          className="p-3.5 rounded-lg border text-sm flex items-center gap-2"
          style={{
            borderColor: saveMessage.type === 'error' ? 'var(--sd-danger)' : 'var(--sd-success)',
            color: saveMessage.type === 'error' ? 'var(--sd-danger)' : 'var(--sd-success)',
            background: 'var(--sd-bg-surface)',
          }}
        >
          {saveMessage.type === 'success' && <Check size={15} />}
          <span>{saveMessage.text}</span>
        </div>
      )}

      {/* Store Profile & Brand Story */}
      <section className="sd-card p-5 sm:p-6 space-y-4">
        <h2 className="sd-display text-lg font-semibold">Store profile & Brand Story</h2>

        <div>
          <label htmlFor="sd-store-name" className="block text-xs font-medium mb-1.5" style={{ color: 'var(--sd-text-secondary)' }}>
            Store name
          </label>
          <input
            id="sd-store-name"
            ref={storeNameRef}
            value={settings.storeName || ''}
            onChange={(e) => setSettings((s) => ({ ...s, storeName: e.target.value }))}
            placeholder="Your storefront display name"
            className="sd-input"
          />
        </div>

        <div>
          <label htmlFor="sd-store-bio" className="block text-xs font-medium mb-1.5" style={{ color: 'var(--sd-text-secondary)' }}>
            Short tagline ({(settings.bio || '').length}/300)
          </label>
          <textarea
            id="sd-store-bio"
            rows={2}
            maxLength={300}
            value={settings.bio || ''}
            onChange={(e) => setSettings((s) => ({ ...s, bio: e.target.value }))}
            placeholder="One or two lines introducing what you make or curate"
            className="sd-input"
            style={{ minHeight: 74 }}
          />
        </div>

        <div>
          <label htmlFor="sd-brand-story" className="block text-xs font-medium mb-1.5" style={{ color: 'var(--sd-text-secondary)' }}>
            Brand Story ({(settings.brandStory || '').length}/1000)
          </label>
          <textarea
            id="sd-brand-story"
            rows={4}
            maxLength={1000}
            value={settings.brandStory || ''}
            onChange={(e) => setSettings((s) => ({ ...s, brandStory: e.target.value }))}
            placeholder="Share your craft origin, materials, workshop values, or studio story."
            className="sd-input"
            style={{ minHeight: 112 }}
          />
        </div>

        <div>
          <label htmlFor="sd-public-location" className="block text-xs font-medium mb-1.5" style={{ color: 'var(--sd-text-secondary)' }}>
            Public city / state
          </label>
          <input
            id="sd-public-location"
            maxLength={80}
            value={settings.publicLocation || ''}
            onChange={(e) => setSettings((s) => ({ ...s, publicLocation: e.target.value }))}
            placeholder="e.g., Jaipur, Rajasthan"
            className="sd-input"
          />
          <p className="text-[11px] mt-1" style={{ color: 'var(--sd-text-muted)' }}>
            Shown on your storefront and Local &amp; Handmade listings. Keep street addresses private.
          </p>
        </div>

        <div className="pt-2 border-t grid grid-cols-1 sm:grid-cols-2 gap-3" style={{ borderColor: 'var(--sd-border)' }}>
          {['instagram', 'twitter', 'website', 'youtube'].map((platform) => (
            <div key={platform}>
              <label
                htmlFor={`sd-social-${platform}`}
                className="block text-xs font-medium mb-1 capitalize"
                style={{ color: 'var(--sd-text-secondary)' }}
              >
                {platform}
              </label>
              <input
                id={`sd-social-${platform}`}
                value={settings.socialLinks?.[platform] || ''}
                onChange={(e) =>
                  setSettings((s) => ({
                    ...s,
                    socialLinks: { ...(s.socialLinks || {}), [platform]: e.target.value },
                  }))
                }
                placeholder={`https://${platform === 'website' ? 'yourstore.in' : `${platform}.com/...`}`}
                className="sd-input"
              />
            </div>
          ))}
        </div>
      </section>

      {/* Notification Preferences (Category-level — Mandatory categories render with NO toggle per Spec §8.7) */}
      <section className="sd-card p-5 sm:p-6 space-y-5">
        <div>
          <h2 className="sd-display text-lg font-semibold">Notification preferences</h2>
          <p className="text-xs mt-1" style={{ color: 'var(--sd-text-secondary)' }}>
            Managed by category. Operational notifications that affect orders, payouts, or compliance cannot be switched off.
          </p>
        </div>

        {/* Mandatory categories — NO toggle rendered */}
        {mandatoryCategories.length > 0 && (
          <div className="space-y-2">
            <p className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--sd-text-muted)' }}>
              Essential operational notices
            </p>
            <ul className="divide-y rounded-lg border" style={{ borderColor: 'var(--sd-border)' }}>
              {mandatoryCategories.map((cat) => (
                <li
                  key={cat.id}
                  className="px-4 py-3 flex items-center justify-between gap-4"
                  style={{ borderColor: 'var(--sd-border)' }}
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{cat.label}</p>
                    <p className="text-xs mt-0.5" style={{ color: 'var(--sd-text-secondary)' }}>
                      {cat.description}
                    </p>
                  </div>
                  <span
                    className="inline-flex items-center gap-1.5 text-xs shrink-0"
                    style={{ color: 'var(--sd-text-muted)' }}
                  >
                    <Lock size={12} aria-hidden="true" />
                    Always on
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Optional categories — clean toggles */}
        {optionalCategories.length > 0 && (
          <div className="space-y-2">
            <p className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--sd-text-muted)' }}>
              Optional updates
            </p>
            <ul className="divide-y rounded-lg border" style={{ borderColor: 'var(--sd-border)' }}>
              {optionalCategories.map((cat) => {
                const enabled = settings.notificationPreferences?.[cat.id] ?? cat.enabled;
                return (
                  <li
                    key={cat.id}
                    className="px-4 py-3 flex items-center justify-between gap-4"
                    style={{ borderColor: 'var(--sd-border)' }}
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium">{cat.label}</p>
                      <p className="text-xs mt-0.5" style={{ color: 'var(--sd-text-secondary)' }}>
                        {cat.description}
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={Boolean(enabled)}
                      aria-label={`${cat.label} notifications`}
                      onClick={() => toggleOptionalPref(cat.id)}
                      className="relative inline-flex items-center shrink-0 rounded-full transition-colors cursor-pointer"
                      style={{
                        width: 44,
                        height: 24,
                        background: enabled ? 'var(--sd-brand-primary)' : 'var(--sd-bg-surface-2)',
                        border: '1px solid var(--sd-border-strong)',
                      }}
                    >
                      <span
                        className="inline-block rounded-full transition-transform"
                        style={{
                          width: 18,
                          height: 18,
                          background: enabled ? 'var(--sd-on-brand)' : 'var(--sd-text-muted)',
                          transform: enabled ? 'translateX(22px)' : 'translateX(2px)',
                        }}
                      />
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </section>

      <div className="flex items-center justify-end">
        <button type="button" onClick={onSave} disabled={saving} className="sd-btn-primary">
          <Save size={15} />
          <span>{saving ? 'Saving…' : 'Save settings'}</span>
        </button>
      </div>
    </div>
  );
}
