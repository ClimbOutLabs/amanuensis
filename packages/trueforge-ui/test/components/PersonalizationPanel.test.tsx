// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { defaultAssistantIdentity } from '@truefoundry/trueforge-core/core/personas/assistantIdentity';

import { AmanRuntimeRail } from '@/components/AmanRuntimeRail.js';
import {
  PersonalizationConflictError,
  PersonalizationProvider,
  type PersonalizationProfile,
} from '@/components/PersonalizationContext.js';
import { PersonalizationPanel } from '@/components/PersonalizationPanel.js';

const initialProfile: PersonalizationProfile = {
  assistant_name: 'Mira',
  assistant_identity: 'A thoughtful local assistant.',
  voice_guidance: 'Warm and direct.',
  user_name: null,
  address_as: null,
  user_profile: 'Values privacy.',
  pinned_preferences: ['Use short summaries.'],
  help_areas: [],
  learned_profile: null,
  learning_enabled: false,
};

describe('PersonalizationPanel', () => {
  it('keeps text learned while the page was open when the person saves another field', async () => {
    const opened: PersonalizationProfile = { ...initialProfile, learned_profile: '- Likes tea.', revision: 1 };
    const learnedSince: PersonalizationProfile = {
      ...opened,
      learned_profile: '- Likes tea.\n- Likes hiking.',
      revision: 2,
    };
    const getProfile = vi.fn<() => Promise<PersonalizationProfile>>();
    getProfile.mockResolvedValueOnce(opened).mockResolvedValue(learnedSince);
    const updateProfile = vi.fn(async (profile: PersonalizationProfile) => {
      if (profile.revision !== 2) {
        throw new PersonalizationConflictError('Your profile changed while this page was open.');
      }
      return { ...profile, revision: 3 };
    });
    render(
      <PersonalizationProvider api={{ getProfile, updateProfile, deleteProfile: async () => {} }}>
        <PersonalizationPanel />
      </PersonalizationProvider>,
    );

    const name = await screen.findByLabelText('Your name');
    // Lets the loaded profile finish filling the form, so it cannot land on top of the typed name.
    await act(async () => {});
    fireEvent.change(name, { target: { value: 'Sam Rivera' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save personalization' }));

    expect(await screen.findByText('Personalization saved.')).toBeInTheDocument();
    expect(updateProfile).toHaveBeenLastCalledWith(
      expect.objectContaining({
        user_name: 'Sam Rivera',
        learned_profile: '- Likes tea.\n- Likes hiking.',
        revision: 2,
      }),
    );
  });

  it('asks for the name and form of address first and saves them', async () => {
    const updateProfile = vi.fn(async profile => ({ ...profile }));
    render(
      <PersonalizationProvider
        api={{
          getProfile: async () => null,
          updateProfile,
          deleteProfile: async () => {},
        }}
      >
        <PersonalizationPanel />
      </PersonalizationProvider>,
    );

    const nameField = await screen.findByLabelText('Your name');
    // Lets the loaded profile finish filling the form, so it cannot land on top of the typed text.
    await act(async () => {});
    const addressField = screen.getByLabelText('How Aman should address you');
    const [firstSection] = screen.getAllByRole('region');
    expect(firstSection).toHaveAccessibleName('About you');
    expect(firstSection).toContainElement(nameField);
    expect(firstSection).toContainElement(addressField);
    // The page opens on the Your profile sub-tab, so the name fields come before everything
    // else: the assistant's own profile sits behind the Assistant profile sub-tab.
    expect(screen.getByRole('tab', { name: 'Your profile' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByLabelText('Name')).not.toBeInTheDocument();

    fireEvent.change(nameField, { target: { value: 'Sam Rivera' } });
    fireEvent.change(addressField, { target: { value: 'Sam' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save personalization' }));

    await waitFor(() =>
      expect(updateProfile).toHaveBeenCalledWith(
        expect.objectContaining({ user_name: 'Sam Rivera', address_as: 'Sam' }),
      ),
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Assistant profile' }));
    expect(screen.getByRole('region', { name: 'Assistant profile' })).toContainElement(screen.getByLabelText('Name'));
    expect(screen.queryByLabelText('Your name')).not.toBeInTheDocument();
  });

  it('loads and saves the profile from Settings while updating the runtime identity', async () => {
    const updateProfile = vi.fn(async profile => ({ ...profile }));
    render(
      <PersonalizationProvider
        api={{
          getProfile: async () => initialProfile,
          updateProfile,
          deleteProfile: async () => {},
        }}
      >
        <PersonalizationPanel />
        <AmanRuntimeRail />
      </PersonalizationProvider>,
    );

    // The assistant's name lives on the Assistant profile sub-tab; the rail shows it either way.
    fireEvent.click(await screen.findByRole('tab', { name: 'Assistant profile' }));
    expect(await screen.findByDisplayValue('Mira')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Mira' })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Sage' } });
    fireEvent.click(screen.getByRole('tab', { name: 'Your profile' }));
    fireEvent.change(screen.getByLabelText('Pinned preference 1'), { target: { value: 'No em dashes.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save personalization' }));

    await waitFor(() =>
      expect(updateProfile).toHaveBeenCalledWith(
        expect.objectContaining({ assistant_name: 'Sage', pinned_preferences: ['No em dashes.'] }),
      ),
    );
    expect(await screen.findByRole('status')).toHaveTextContent('Personalization saved.');
    expect(screen.getByRole('heading', { name: 'Sage' })).toBeInTheDocument();
  });

  it('keeps focus and accumulates every character typed into a new pinned preference', async () => {
    // Regression test: a row keyed by its own (changing) text remounts the <input> on every
    // keystroke, which drops focus after the first character. Simulate real typing —
    // one `change` per keystroke, each carrying the accumulated value, the way a browser fires
    // them — and assert the row's DOM node never changes underneath the user.
    //
    // Also covers the second way rows used to remount: the profile-sync effect used to depend on
    // `onProfileChange`, so a host that supplies it inline (a fresh function identity on every one
    // of its own renders, unrelated to the profile) would regenerate every row id and remount the
    // inputs. `Host` re-renders mid-typing with a new `onProfileChange` each time, and the profile
    // itself never changes, so the row must survive that too.
    const updateProfile = vi.fn(async (profile: PersonalizationProfile) => ({ ...profile }));
    // Held stable across `Host` re-renders (unlike `onProfileChange` below) so the only thing
    // varying is the callback identity, isolating what this test is regression-covering.
    const api = {
      getProfile: async () => ({ ...initialProfile, pinned_preferences: [] }),
      updateProfile,
      deleteProfile: async () => {},
    };

    function Host() {
      const [, forceRerender] = useState(0);
      return (
        <PersonalizationProvider api={api}>
          <PersonalizationPanel onProfileChange={() => {}} />
          <button type="button" onClick={() => forceRerender(current => current + 1)}>
            Re-render host
          </button>
        </PersonalizationProvider>
      );
    }

    render(<Host />);

    await screen.findByLabelText('Your name');
    // Lets the loaded profile finish filling the form, so it cannot replace the row the click adds.
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: '+ Add preference' }));

    const input = screen.getByLabelText('Pinned preference 1');
    const text = 'Prefers metric units';
    for (let typed = 1; typed <= text.length; typed += 1) {
      fireEvent.change(screen.getByLabelText('Pinned preference 1'), { target: { value: text.slice(0, typed) } });
      // A stable row key keeps this the same element across keystrokes; an index/value-derived
      // key remounts the row here, handing back a brand-new (unfocused) input.
      expect(screen.getByLabelText('Pinned preference 1')).toBe(input);

      if (typed === Math.floor(text.length / 2)) {
        fireEvent.click(screen.getByRole('button', { name: 'Re-render host' }));
        // Same check, now after a parent render that only changed the callback's identity.
        expect(screen.getByLabelText('Pinned preference 1')).toBe(input);
      }
    }

    expect(input).toHaveValue(text);
  });

  it('shows no help-area picker in Settings and keeps the help areas already saved', async () => {
    // The "What would help you most?" picker lives on the New Chat home, not in Settings.
    // Areas a person already picked stay on their profile: a Settings save carries them
    // through unchanged rather than dropping them with the removed section.
    const updateProfile = vi.fn(async (profile: PersonalizationProfile) => ({ ...profile }));
    render(
      <PersonalizationProvider
        api={{
          getProfile: async () => ({ ...initialProfile, help_areas: ['new_country', 'family'] }),
          updateProfile,
          deleteProfile: async () => {},
        }}
      >
        <PersonalizationPanel />
      </PersonalizationProvider>,
    );

    fireEvent.click(await screen.findByRole('tab', { name: 'Assistant profile' }));
    await screen.findByDisplayValue('Mira');
    expect(screen.queryByText('What would help you most?')).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: 'I just moved here' })).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: 'Someone I look after' })).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Sage' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save personalization' }));

    await waitFor(() =>
      expect(updateProfile).toHaveBeenCalledWith(
        expect.objectContaining({ assistant_name: 'Sage', help_areas: ['new_country', 'family'] }),
      ),
    );
    expect(await screen.findByRole('status')).toHaveTextContent('Personalization saved.');
  });

  it('clears the persisted profile and resets the form', async () => {
    const deleteProfile = vi.fn(async () => {});
    render(
      <PersonalizationProvider
        api={{
          getProfile: async () => initialProfile,
          updateProfile: async profile => profile,
          deleteProfile,
        }}
      >
        <PersonalizationPanel />
      </PersonalizationProvider>,
    );

    fireEvent.click(await screen.findByRole('tab', { name: 'Assistant profile' }));
    expect(await screen.findByDisplayValue('Mira')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));

    await waitFor(() => expect(deleteProfile).toHaveBeenCalledOnce());
    expect(screen.getByLabelText('Name')).toHaveValue('');
    expect(screen.getByRole('status')).toHaveTextContent('Personalization cleared.');
  });

  it('clears only this page and keeps the learned profile, its switch and the help areas', async () => {
    // The learned profile lives on Settings > Memory now, out of sight from this page, so
    // Clear all here must not delete it or turn learning off.
    const learned: PersonalizationProfile = {
      ...initialProfile,
      user_name: 'Sam Rivera',
      help_areas: ['family'],
      learned_profile: '# Learned\n\n- Enjoys woodworking.',
      learning_enabled: true,
    };
    const deleteProfile = vi.fn(async () => {});
    const updateProfile = vi.fn(async (profile: PersonalizationProfile) => profile);
    render(
      <PersonalizationProvider api={{ getProfile: async () => learned, updateProfile, deleteProfile }}>
        <PersonalizationPanel />
      </PersonalizationProvider>,
    );

    expect(await screen.findByDisplayValue('Sam Rivera')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));

    await waitFor(() => expect(updateProfile).toHaveBeenCalledOnce());
    expect(deleteProfile).not.toHaveBeenCalled();
    expect(updateProfile.mock.calls[0]?.[0]).toEqual({
      assistant_name: null,
      assistant_identity: null,
      voice_guidance: null,
      user_name: null,
      address_as: null,
      user_profile: null,
      pinned_preferences: [],
      help_areas: ['family'],
      learned_profile: '# Learned\n\n- Enjoys woodworking.',
      learning_enabled: true,
    });
    expect(await screen.findByRole('status')).toHaveTextContent('Personalization cleared.');
    expect(screen.getByLabelText('Your name')).toHaveValue('');
  });

  it('carries the learned profile fields through a save without inventing a learning switch', async () => {
    // The Learned profile block lives under Settings > Memory now; this panel no longer shows
    // it. The fields are still on the profile the panel saves, so they ride through a save
    // unchanged, like the help areas. And a host predating the toggle sends no switch: sending
    // an invented key back would be rejected by a host that does not know it, and would fail
    // every save the user makes.
    const withoutSwitch: PersonalizationProfile = {
      assistant_name: 'Mira',
      assistant_identity: null,
      voice_guidance: null,
      user_name: null,
      address_as: null,
      user_profile: null,
      pinned_preferences: [],
      help_areas: [],
      learned_profile: '# Learned\n\n- Enjoys woodworking.',
    };
    const updateProfile = vi.fn(async (profile: PersonalizationProfile) => ({ ...profile }));
    render(
      <PersonalizationProvider
        api={{ getProfile: async () => withoutSwitch, updateProfile, deleteProfile: async () => {} }}
      >
        <PersonalizationPanel />
      </PersonalizationProvider>,
    );

    fireEvent.click(await screen.findByRole('tab', { name: 'Assistant profile' }));
    await screen.findByDisplayValue('Mira');
    expect(screen.queryByRole('heading', { name: 'Learned profile' })).not.toBeInTheDocument();
    expect(screen.queryByRole('switch', { name: 'Learn from conversations' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Save personalization' }));
    await waitFor(() => expect(updateProfile).toHaveBeenCalledOnce());
    expect(updateProfile.mock.calls[0]?.[0]).not.toHaveProperty('learning_enabled');
    expect(updateProfile.mock.calls[0]?.[0]).toHaveProperty('learned_profile', '# Learned\n\n- Enjoys woodworking.');
    expect(await screen.findByRole('status')).toHaveTextContent('Personalization saved.');
  });

  it('keeps one shared form across the sub-tabs and saves the learned profile through untouched', async () => {
    const updateProfile = vi.fn(async (profile: PersonalizationProfile) => ({ ...profile }));
    render(
      <PersonalizationProvider
        api={{
          getProfile: async () => ({ ...initialProfile, learned_profile: '# Learned\n\n- Enjoys woodworking.' }),
          updateProfile,
          deleteProfile: async () => {},
        }}
      >
        <PersonalizationPanel />
      </PersonalizationProvider>,
    );

    // The learned profile is edited under Settings > Memory, not here: neither sub-tab shows
    // it, but it stays on the profile this form saves.
    const nameField = await screen.findByLabelText('Your name');
    // Lets the loaded profile finish filling the form, so it cannot land on top of the typed text.
    await act(async () => {});
    expect(screen.queryByRole('heading', { name: 'Learned profile' })).not.toBeInTheDocument();
    fireEvent.change(nameField, { target: { value: 'Sam Rivera' } });

    fireEvent.click(screen.getByRole('tab', { name: 'Assistant profile' }));
    expect(screen.queryByLabelText('Your name')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Learned profile' })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Sage' } });

    // The one Save below the sub-tabs carries the edits from both in a single profile, with
    // the learned profile riding through unchanged.
    fireEvent.click(screen.getByRole('button', { name: 'Save personalization' }));
    await waitFor(() =>
      expect(updateProfile).toHaveBeenCalledWith(
        expect.objectContaining({
          user_name: 'Sam Rivera',
          assistant_name: 'Sage',
          learned_profile: '# Learned\n\n- Enjoys woodworking.',
        }),
      ),
    );
  });

  it('shows the default identity without saving it, with accessible helper and start control', async () => {
    const updateProfile = vi.fn(async (profile: PersonalizationProfile) => ({ ...profile }));
    render(
      <PersonalizationProvider
        api={{
          getProfile: async () => ({ ...initialProfile, assistant_identity: null }),
          updateProfile,
          deleteProfile: async () => {},
        }}
      >
        <PersonalizationPanel />
      </PersonalizationProvider>,
    );

    fireEvent.click(await screen.findByRole('tab', { name: 'Assistant profile' }));
    const identity = await screen.findByLabelText('Identity');
    await act(async () => {});

    expect(identity).toHaveAttribute('placeholder', 'How should the assistant act and sound?');
    expect(identity).toHaveAttribute('aria-describedby', 'personalization-identity-help');
    expect(screen.getByText('Leave this empty to use the default identity.')).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Default identity' })).toBeInTheDocument();
    const preview = screen.getByRole('region', { name: 'Default identity' });
    expect(preview).toHaveTextContent(defaultAssistantIdentity('Mira'));
    expect(preview).toHaveAttribute('tabindex', '0');
    expect(preview).toHaveClass('max-h-40');
    expect(preview).toHaveClass('overflow-y-auto');
    expect(preview).toHaveClass('whitespace-pre-wrap');
    expect(preview).toHaveClass('break-words');
    expect(preview).toHaveClass('focus-visible:ring-2');
    const start = screen.getByRole('button', { name: 'Start from the default' });
    expect(start).toHaveAttribute('type', 'button');
    expect(updateProfile).not.toHaveBeenCalled();

    const save = screen.getByRole('button', { name: 'Save personalization' });
    const clear = screen.getByRole('button', { name: 'Clear all' });
    const actions = screen.getByRole('group', { name: 'Personalization actions' });
    expect(actions).toContainElement(save);
    expect(actions).toContainElement(clear);
    expect(save.closest('form')).toBe(actions.closest('form'));
    const fieldsScroller = identity.closest('.overflow-y-auto');
    expect(fieldsScroller).not.toBeNull();
    expect(fieldsScroller).toContainElement(start);
    expect(fieldsScroller).not.toContainElement(save);
    expect(fieldsScroller).not.toContainElement(clear);

    fireEvent.click(screen.getByRole('button', { name: 'Save personalization' }));
    await waitFor(() =>
      expect(updateProfile).toHaveBeenCalledWith(expect.objectContaining({ assistant_identity: null })),
    );
  });

  it('copies the default, refreshes it with Name while unedited, and fixes it once edited', async () => {
    const updateProfile = vi.fn(async (profile: PersonalizationProfile) => ({ ...profile }));
    render(
      <PersonalizationProvider
        api={{
          getProfile: async () => ({ ...initialProfile, assistant_identity: null }),
          updateProfile,
          deleteProfile: async () => {},
        }}
      >
        <PersonalizationPanel />
      </PersonalizationProvider>,
    );

    fireEvent.click(await screen.findByRole('tab', { name: 'Assistant profile' }));
    const identity = await screen.findByLabelText('Identity');
    await act(async () => {});

    fireEvent.click(screen.getByRole('button', { name: 'Start from the default' }));
    expect(identity).toHaveValue(defaultAssistantIdentity('Mira'));
    expect(updateProfile).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Sage' } });
    expect(identity).toHaveValue(defaultAssistantIdentity('Sage'));

    fireEvent.change(identity, { target: { value: 'Custom identity.' } });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Mira' } });
    expect(identity).toHaveValue('Custom identity.');
  });

  it('loads a saved identity and updates the default preview independently of the identity text', async () => {
    render(
      <PersonalizationProvider
        api={{
          getProfile: async () => ({ ...initialProfile, assistant_identity: 'Saved identity.' }),
          updateProfile: async profile => ({ ...profile }),
          deleteProfile: async () => {},
        }}
      >
        <PersonalizationPanel />
      </PersonalizationProvider>,
    );

    fireEvent.click(await screen.findByRole('tab', { name: 'Assistant profile' }));
    const identity = await screen.findByLabelText('Identity');
    await act(async () => {});
    expect(identity).toHaveValue('Saved identity.');

    const preview = screen.getByRole('region', { name: 'Default identity' });
    expect(preview).toHaveTextContent(defaultAssistantIdentity('Mira'));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Sage' } });
    expect(preview).toHaveTextContent(defaultAssistantIdentity('Sage'));
    expect(identity).toHaveValue('Saved identity.');
  });

  it('replaces an existing identity from the default instead of adding to it', async () => {
    render(
      <PersonalizationProvider
        api={{
          getProfile: async () => ({ ...initialProfile, assistant_identity: 'Saved identity.' }),
          updateProfile: async profile => ({ ...profile }),
          deleteProfile: async () => {},
        }}
      >
        <PersonalizationPanel />
      </PersonalizationProvider>,
    );

    fireEvent.click(await screen.findByRole('tab', { name: 'Assistant profile' }));
    const identity = await screen.findByLabelText('Identity');
    await act(async () => {});
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: '  Sage  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Start from the default' }));
    expect(identity).toHaveValue(defaultAssistantIdentity('Sage'));
  });

  it('saves an edited identity verbatim', async () => {
    const updateProfile = vi.fn(async (profile: PersonalizationProfile) => ({ ...profile }));
    render(
      <PersonalizationProvider
        api={{
          getProfile: async () => ({ ...initialProfile, assistant_identity: 'Saved identity.' }),
          updateProfile,
          deleteProfile: async () => {},
        }}
      >
        <PersonalizationPanel />
      </PersonalizationProvider>,
    );

    fireEvent.click(await screen.findByRole('tab', { name: 'Assistant profile' }));
    const identity = await screen.findByLabelText('Identity');
    await act(async () => {});
    fireEvent.change(identity, { target: { value: 'A custom identity.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save personalization' }));

    await waitFor(() =>
      expect(updateProfile).toHaveBeenCalledWith(expect.objectContaining({ assistant_identity: 'A custom identity.' })),
    );
  });

  it('clears only Identity and saves null, including a whitespace-only value', async () => {
    const updateProfile = vi.fn(async (profile: PersonalizationProfile) => ({ ...profile }));
    render(
      <PersonalizationProvider
        api={{
          getProfile: async () => ({
            ...initialProfile,
            assistant_identity: 'Saved identity.',
            learned_profile: '# Learned\n\n- Enjoys woodworking.',
          }),
          updateProfile,
          deleteProfile: async () => {},
        }}
      >
        <PersonalizationPanel />
      </PersonalizationProvider>,
    );

    fireEvent.click(await screen.findByRole('tab', { name: 'Assistant profile' }));
    const identity = await screen.findByLabelText('Identity');
    await act(async () => {});
    fireEvent.change(identity, { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save personalization' }));

    await waitFor(() =>
      expect(updateProfile).toHaveBeenCalledWith(
        expect.objectContaining({
          assistant_identity: null,
          user_profile: 'Values privacy.',
          learned_profile: '# Learned\n\n- Enjoys woodworking.',
        }),
      ),
    );
  });

  it('disables copying when the default exceeds the field limit', async () => {
    const longName = 'n'.repeat(1_500);
    expect(defaultAssistantIdentity(longName).length).toBeGreaterThan(2_000);
    const updateProfile = vi.fn(async (profile: PersonalizationProfile) => ({ ...profile }));
    render(
      <PersonalizationProvider
        api={{
          getProfile: async () => ({ ...initialProfile, assistant_name: longName, assistant_identity: null }),
          updateProfile,
          deleteProfile: async () => {},
        }}
      >
        <PersonalizationPanel />
      </PersonalizationProvider>,
    );

    fireEvent.click(await screen.findByRole('tab', { name: 'Assistant profile' }));
    await screen.findByLabelText('Identity');
    expect(screen.getByRole('button', { name: 'Start from the default' })).toBeDisabled();
    expect(screen.getByText(/2,000-character limit/)).toBeInTheDocument();
  });

  it('disables copying when cross-tab unsaved edits would exceed the total limit', async () => {
    const updateProfile = vi.fn(async (profile: PersonalizationProfile) => ({ ...profile }));
    render(
      <PersonalizationProvider
        api={{
          getProfile: async () => ({
            assistant_name: 'Mira',
            assistant_identity: null,
            voice_guidance: null,
            user_name: null,
            address_as: null,
            user_profile: null,
            pinned_preferences: [],
            help_areas: [],
            learned_profile: null,
            learning_enabled: false,
          }),
          updateProfile,
          deleteProfile: async () => {},
        }}
      >
        <PersonalizationPanel />
      </PersonalizationProvider>,
    );

    const profileField = await screen.findByLabelText('More about you');
    await act(async () => {});
    fireEvent.change(profileField, { target: { value: 'p'.repeat(2_000) } });
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'u'.repeat(2_000) } });
    fireEvent.change(screen.getByLabelText('How Mira should address you'), { target: { value: 'a'.repeat(1_000) } });
    fireEvent.click(screen.getByRole('tab', { name: 'Assistant profile' }));
    await screen.findByLabelText('Identity');

    expect(screen.getByRole('button', { name: 'Start from the default' })).toBeDisabled();
    expect(screen.getByText(/5,500-character total/)).toBeInTheDocument();
  });

  it('computes copy eligibility from normalized trimmed profile fields', async () => {
    render(
      <PersonalizationProvider
        api={{
          getProfile: async () => ({
            assistant_name: 'Mira',
            assistant_identity: null,
            voice_guidance: null,
            user_name: null,
            address_as: null,
            user_profile: null,
            pinned_preferences: [],
            help_areas: [],
            learned_profile: null,
            learning_enabled: false,
          }),
          updateProfile: async profile => ({ ...profile }),
          deleteProfile: async () => {},
        }}
      >
        <PersonalizationPanel />
      </PersonalizationProvider>,
    );

    await screen.findByLabelText('More about you');
    await act(async () => {});
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: ' '.repeat(2_000) + 'u' } });
    fireEvent.change(screen.getByLabelText('How Mira should address you'), {
      target: { value: ' '.repeat(2_000) + 'a' },
    });
    fireEvent.change(screen.getByLabelText('More about you'), { target: { value: 'p'.repeat(2_000) } });
    fireEvent.click(screen.getByRole('tab', { name: 'Assistant profile' }));
    await screen.findByLabelText('Identity');

    expect(screen.getByRole('button', { name: 'Start from the default' })).toBeEnabled();
    expect(screen.getByText('Leave this empty to use the default identity.')).toBeInTheDocument();
  });

  it('excludes learned-profile content from the aggregate copy limit', async () => {
    render(
      <PersonalizationProvider
        api={{
          getProfile: async () => ({
            assistant_name: 'Mira',
            assistant_identity: null,
            voice_guidance: null,
            user_name: 'u'.repeat(2_000),
            address_as: 'a'.repeat(568),
            user_profile: 'p'.repeat(2_000),
            pinned_preferences: [],
            help_areas: [],
            learned_profile: 'L'.repeat(4_000),
            learning_enabled: true,
          }),
          updateProfile: async profile => ({ ...profile }),
          deleteProfile: async () => {},
        }}
      >
        <PersonalizationPanel />
      </PersonalizationProvider>,
    );

    fireEvent.click(await screen.findByRole('tab', { name: 'Assistant profile' }));
    await screen.findByLabelText('Identity');
    await act(async () => {});

    expect(screen.getByRole('button', { name: 'Start from the default' })).toBeEnabled();
    expect(screen.getByText('Leave this empty to use the default identity.')).toBeInTheDocument();
    expect(screen.queryByText(/5,500-character total/)).not.toBeInTheDocument();
  });

  it('blocks a Name refresh over the field cap with an announced warning and resumes after shortening', async () => {
    const updateProfile = vi.fn(async (profile: PersonalizationProfile) => ({ ...profile }));
    render(
      <PersonalizationProvider
        api={{
          getProfile: async () => ({ ...initialProfile, assistant_identity: null }),
          updateProfile,
          deleteProfile: async () => {},
        }}
      >
        <PersonalizationPanel />
      </PersonalizationProvider>,
    );

    fireEvent.click(await screen.findByRole('tab', { name: 'Assistant profile' }));
    const identity = await screen.findByLabelText('Identity');
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: 'Start from the default' }));
    expect(identity).toHaveValue(defaultAssistantIdentity('Mira'));

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'n'.repeat(1_500) } });
    expect(identity).toHaveValue(defaultAssistantIdentity('Mira'));
    const warning = screen.getByText(
      'Identity still uses the previous name. Shorten Name to keep the default identity within 2,000 characters.',
    );
    expect(warning).toHaveAttribute('role', 'status');
    expect(identity).toHaveAttribute(
      'aria-describedby',
      'personalization-identity-help personalization-identity-warning',
    );

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Sage' } });
    expect(identity).toHaveValue(defaultAssistantIdentity('Sage'));
    expect(
      screen.queryByText(
        'Identity still uses the previous name. Shorten Name to keep the default identity within 2,000 characters.',
      ),
    ).not.toBeInTheDocument();
  });

  it('blocks a Name refresh over the total cap with an announced warning and resumes after shortening', async () => {
    const nearLimitProfile: PersonalizationProfile = {
      assistant_name: 'Mira',
      assistant_identity: null,
      voice_guidance: null,
      user_name: 'u'.repeat(1_500),
      address_as: 'a'.repeat(1_000),
      user_profile: 'p'.repeat(2_000),
      pinned_preferences: [],
      help_areas: [],
      learned_profile: null,
      learning_enabled: false,
    };
    render(
      <PersonalizationProvider
        api={{
          getProfile: async () => nearLimitProfile,
          updateProfile: async profile => ({ ...profile }),
          deleteProfile: async () => {},
        }}
      >
        <PersonalizationPanel />
      </PersonalizationProvider>,
    );

    fireEvent.click(await screen.findByRole('tab', { name: 'Assistant profile' }));
    await screen.findByLabelText('Identity');
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: 'Start from the default' }));
    expect(screen.getByLabelText('Identity')).toHaveValue(defaultAssistantIdentity('Mira'));

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Mira' + 'x'.repeat(400) } });

    expect(screen.getByLabelText('Identity')).toHaveValue(defaultAssistantIdentity('Mira'));
    expect(
      screen.getByText('Identity was not updated. Shorten Name or other profile text to stay within 5,500 characters.'),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Your profile' }));
    fireEvent.change(screen.getByLabelText('More about you'), { target: { value: 'Short profile.' } });
    fireEvent.click(screen.getByRole('tab', { name: 'Assistant profile' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Sage' } });

    expect(screen.getByLabelText('Identity')).toHaveValue(defaultAssistantIdentity('Sage'));
    expect(
      screen.queryByText(
        'Identity was not updated. Shorten Name or other profile text to stay within 5,500 characters.',
      ),
    ).not.toBeInTheDocument();
  });

  it('refreshes an unedited blocked copy after another profile field is shortened, then saves the new name', async () => {
    const nearLimitProfile: PersonalizationProfile = {
      assistant_name: 'Mira',
      assistant_identity: null,
      voice_guidance: null,
      user_name: 'u'.repeat(1_500),
      address_as: 'a'.repeat(1_000),
      user_profile: 'p'.repeat(2_000),
      pinned_preferences: [],
      help_areas: [],
      learned_profile: null,
      learning_enabled: false,
    };
    const updateProfile = vi.fn(async (profile: PersonalizationProfile) => ({ ...profile }));
    render(
      <PersonalizationProvider
        api={{
          getProfile: async () => nearLimitProfile,
          updateProfile,
          deleteProfile: async () => {},
        }}
      >
        <PersonalizationPanel />
      </PersonalizationProvider>,
    );

    fireEvent.click(await screen.findByRole('tab', { name: 'Assistant profile' }));
    await screen.findByLabelText('Identity');
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: 'Start from the default' }));
    const nextName = 'Mira' + 'x'.repeat(150);
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: nextName } });
    expect(
      screen.getByText('Identity was not updated. Shorten Name or other profile text to stay within 5,500 characters.'),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Your profile' }));
    fireEvent.change(screen.getByLabelText('More about you'), { target: { value: 'Short profile.' } });
    fireEvent.click(screen.getByRole('tab', { name: 'Assistant profile' }));

    expect(screen.getByLabelText('Identity')).toHaveValue(defaultAssistantIdentity(nextName));
    expect(
      screen.queryByText(
        'Identity was not updated. Shorten Name or other profile text to stay within 5,500 characters.',
      ),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Save personalization' }));
    await waitFor(() =>
      expect(updateProfile).toHaveBeenCalledWith(
        expect.objectContaining({
          assistant_name: nextName,
          assistant_identity: defaultAssistantIdentity(nextName),
        }),
      ),
    );
  });

  it('keeps copied-default recovery state when Clear all is rejected, then resumes and saves the new name', async () => {
    const nearLimitProfile: PersonalizationProfile = {
      assistant_name: 'Mira',
      assistant_identity: null,
      voice_guidance: null,
      user_name: 'u'.repeat(1_500),
      address_as: 'a'.repeat(1_000),
      user_profile: 'p'.repeat(2_000),
      pinned_preferences: [],
      help_areas: [],
      learned_profile: null,
      learning_enabled: false,
    };
    const updateProfile = vi.fn(async (profile: PersonalizationProfile) => profile);
    const deleteProfile = vi.fn(async () => {
      throw new Error('Could not clear personalization.');
    });
    render(
      <PersonalizationProvider api={{ getProfile: async () => nearLimitProfile, updateProfile, deleteProfile }}>
        <PersonalizationPanel />
      </PersonalizationProvider>,
    );

    fireEvent.click(await screen.findByRole('tab', { name: 'Assistant profile' }));
    const identity = await screen.findByLabelText('Identity');
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: 'Start from the default' }));
    const nextName = 'Mira' + 'x'.repeat(150);
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: nextName } });
    const warning = 'Identity was not updated. Shorten Name or other profile text to stay within 5,500 characters.';
    expect(screen.getByText(warning)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
    await waitFor(() => expect(deleteProfile).toHaveBeenCalledOnce());
    expect(await screen.findByText('Could not clear personalization.')).toBeInTheDocument();
    expect(screen.getByLabelText('Name')).toHaveValue(nextName);
    expect(identity).toHaveValue(defaultAssistantIdentity('Mira'));
    expect(screen.getByText(warning)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Your profile' }));
    fireEvent.change(screen.getByLabelText('More about you'), { target: { value: 'Short profile.' } });
    fireEvent.click(screen.getByRole('tab', { name: 'Assistant profile' }));

    expect(screen.queryByText(warning)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Identity')).toHaveValue(defaultAssistantIdentity(nextName));

    fireEvent.click(screen.getByRole('button', { name: 'Save personalization' }));
    await waitFor(() =>
      expect(updateProfile).toHaveBeenCalledWith(
        expect.objectContaining({
          assistant_name: nextName,
          assistant_identity: defaultAssistantIdentity(nextName),
        }),
      ),
    );
  });
});
