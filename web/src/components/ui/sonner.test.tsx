import { describe, it, expect } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { toast } from 'sonner';
import { Toaster } from './sonner';

describe('Toaster', () => {
  it('gives toasts a close button', async () => {
    render(<Toaster />);
    act(() => {
      toast.success('Saved');
    });

    expect(await screen.findByRole('button', { name: 'Close toast' })).toBeInTheDocument();
  });
});
