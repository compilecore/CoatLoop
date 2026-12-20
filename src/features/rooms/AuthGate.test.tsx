// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AuthGate } from './AuthGate';

const mocks = vi.hoisted(() => ({ currentUser: vi.fn(), signUp: vi.fn(), confirmSignUp: vi.fn(), resendConfirmation: vi.fn(), signIn: vi.fn(), signOut: vi.fn() }));
vi.mock('./auth', () => mocks);
const user = { userId: 'sub', email: 'friend@example.com', displayName: 'Friend' };
beforeEach(() => { mocks.currentUser.mockResolvedValue(null); mocks.signUp.mockResolvedValue(undefined); mocks.confirmSignUp.mockResolvedValue(undefined); mocks.signIn.mockResolvedValue(user); window.history.replaceState({}, '', '/join?code=ABC123'); });
afterEach(() => { cleanup(); vi.clearAllMocks(); window.history.replaceState({}, '', '/'); });

describe('sign-up and login', () => {
  it('keeps the invite link during signup, verification and sign-in', async () => {
    render(<AuthGate>{signedIn => <p>Signed in as {signedIn.displayName}</p>}</AuthGate>);
    fireEvent.click(await screen.findByRole('button', { name: 'New here? Create an account' }));
    fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'Friend' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'friend@example.com' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'Password!123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    await screen.findByLabelText('Verification code');
    fireEvent.change(screen.getByLabelText('Verification code'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify email' }));
    await screen.findByText('Email verified! Sign in to continue.');
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(mocks.signIn).toHaveBeenCalledWith('friend@example.com', 'Password!123'));
    expect(await screen.findByText('Signed in as Friend')).toBeTruthy();
    expect(window.location.pathname + window.location.search).toBe('/join?code=ABC123');
  });
});
