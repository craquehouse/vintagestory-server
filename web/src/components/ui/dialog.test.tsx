/**
 * Tests for dialog components.
 *
 * Tests Radix UI dialog wrapper components including Dialog root,
 * DialogTrigger, DialogClose, DialogPortal, DialogOverlay, DialogContent,
 * DialogHeader, DialogFooter, DialogTitle, and DialogDescription.
 */

import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import {
  Dialog,
  DialogTrigger,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
} from './dialog';

describe('Dialog', () => {
  describe('Dialog root', () => {
    it('passes props to Radix Root', () => {
      render(
        <Dialog defaultOpen={false}>
          <DialogTrigger data-testid="trigger">Open</DialogTrigger>
        </Dialog>
      );

      const trigger = screen.getByTestId('trigger');
      expect(trigger).toHaveAttribute('aria-expanded', 'false');
    });
  });

  describe('DialogTrigger', () => {
    it('renders button text', () => {
      render(
        <Dialog>
          <DialogTrigger data-testid="dialog-trigger">Click Me</DialogTrigger>
        </Dialog>
      );

      expect(screen.getByTestId('dialog-trigger')).toHaveTextContent('Click Me');
    });

    it('has correct button type', () => {
      render(
        <Dialog>
          <DialogTrigger data-testid="dialog-trigger">Open</DialogTrigger>
        </Dialog>
      );

      expect(screen.getByTestId('dialog-trigger')).toHaveAttribute('type', 'button');
    });
  });

  describe('DialogClose', () => {
    it('renders children content', () => {
      render(
        <Dialog>
          <DialogTrigger>Open</DialogTrigger>
          <DialogClose data-testid="dialog-close">
            <span>Close Dialog</span>
          </DialogClose>
        </Dialog>
      );

      expect(screen.getByTestId('dialog-close')).toHaveTextContent('Close Dialog');
    });

    it('has correct button type', () => {
      render(
        <Dialog>
          <DialogTrigger>Open</DialogTrigger>
          <DialogClose data-testid="dialog-close">Close</DialogClose>
        </Dialog>
      );

      expect(screen.getByTestId('dialog-close')).toHaveAttribute('type', 'button');
    });
  });

  describe('DialogContent', () => {
    it('renders the content and the overlay in a portal, outside its parent', () => {
      const { container } = render(
        <Dialog open={true}>
          <DialogContent data-testid="dialog-content">
            <DialogTitle>Title</DialogTitle>
            <DialogDescription>Description</DialogDescription>
            <div>Content</div>
          </DialogContent>
        </Dialog>
      );

      expect(screen.getByTestId('dialog-content')).toBeInTheDocument();
      expect(document.querySelector('[data-slot="dialog-overlay"]')).toBeInTheDocument();
      expect(container).toBeEmptyDOMElement();
    });

    it('renders children', () => {
      render(
        <Dialog open={true}>
          <DialogContent>
            <DialogTitle>Title</DialogTitle>
            <DialogDescription>Description</DialogDescription>
            <div data-testid="dialog-child">Test Content</div>
          </DialogContent>
        </Dialog>
      );

      expect(screen.getByTestId('dialog-child')).toHaveTextContent('Test Content');
    });

    it('shows close button by default', () => {
      render(
        <Dialog open={true}>
          <DialogContent data-testid="dialog-content">
            <DialogTitle>Title</DialogTitle>
            <DialogDescription>Description</DialogDescription>
            Content
          </DialogContent>
        </Dialog>
      );

      // Close button should have sr-only text
      expect(screen.getByText('Close')).toBeInTheDocument();
    });

    it('gives the close button a 44px box with the 16px icon centred in it (Story 21.5)', () => {
      render(
        <Dialog open={true}>
          <DialogContent>
            <DialogTitle>Title</DialogTitle>
            <DialogDescription>Description</DialogDescription>
          </DialogContent>
        </Dialog>
      );

      const close = screen.getByRole('button', { name: 'Close' });
      expect(close).toHaveAttribute('data-slot', 'dialog-close');
      expect(close).toHaveClass(
        'size-11',
        'top-0.5',
        'right-0.5',
        'inline-flex',
        'items-center',
        'justify-center'
      );
      expect(close).not.toHaveClass('top-4');
      expect(close).not.toHaveClass('right-4');
      // The icon keeps its 16px size from [&_svg:not([class*='size-'])]:size-4
      expect(close.querySelector('svg')?.getAttribute('class')).not.toMatch(/size-/);
    });

    it('hides close button when showCloseButton is false', () => {
      render(
        <Dialog open={true}>
          <DialogContent showCloseButton={false}>
            <DialogTitle>Title</DialogTitle>
            <DialogDescription>Description</DialogDescription>
            Content
          </DialogContent>
        </Dialog>
      );

      expect(screen.queryByText('Close')).not.toBeInTheDocument();
    });

    it('applies custom className', () => {
      render(
        <Dialog open={true}>
          <DialogContent data-testid="dialog-content" className="custom-content">
            <DialogTitle>Title</DialogTitle>
            <DialogDescription>Description</DialogDescription>
            Content
          </DialogContent>
        </Dialog>
      );

      expect(screen.getByTestId('dialog-content').className).toContain('custom-content');
    });
  });

  describe('DialogHeader', () => {
    it('renders children content', () => {
      render(
        <Dialog>
          <DialogTrigger>Open</DialogTrigger>
          <DialogHeader data-testid="dialog-header">
            <h2>Dialog Title</h2>
          </DialogHeader>
        </Dialog>
      );

      expect(screen.getByTestId('dialog-header')).toHaveTextContent('Dialog Title');
    });

    it('applies custom className', () => {
      render(
        <Dialog>
          <DialogTrigger>Open</DialogTrigger>
          <DialogHeader data-testid="dialog-header" className="custom-header">
            Title
          </DialogHeader>
        </Dialog>
      );

      expect(screen.getByTestId('dialog-header').className).toContain('custom-header');
    });
  });

  describe('DialogFooter', () => {
    it('renders children content', () => {
      render(
        <Dialog>
          <DialogTrigger>Open</DialogTrigger>
          <DialogFooter data-testid="dialog-footer">
            <button>Cancel</button>
            <button>Confirm</button>
          </DialogFooter>
        </Dialog>
      );

      const footer = screen.getByTestId('dialog-footer');
      expect(footer).toHaveTextContent('Cancel');
      expect(footer).toHaveTextContent('Confirm');
    });

    it('applies custom className', () => {
      render(
        <Dialog>
          <DialogTrigger>Open</DialogTrigger>
          <DialogFooter data-testid="dialog-footer" className="custom-footer">
            Actions
          </DialogFooter>
        </Dialog>
      );

      expect(screen.getByTestId('dialog-footer').className).toContain('custom-footer');
    });
  });

  describe('DialogTitle', () => {
    it('renders title text', () => {
      render(
        <Dialog>
          <DialogTrigger>Open</DialogTrigger>
          <DialogTitle data-testid="dialog-title">My Dialog</DialogTitle>
        </Dialog>
      );

      expect(screen.getByTestId('dialog-title')).toHaveTextContent('My Dialog');
    });

    it('applies custom className', () => {
      render(
        <Dialog>
          <DialogTrigger>Open</DialogTrigger>
          <DialogTitle data-testid="dialog-title" className="custom-title">
            Title
          </DialogTitle>
        </Dialog>
      );

      expect(screen.getByTestId('dialog-title').className).toContain('custom-title');
    });
  });

  describe('DialogDescription', () => {
    it('renders description text', () => {
      render(
        <Dialog>
          <DialogTrigger>Open</DialogTrigger>
          <DialogDescription data-testid="dialog-description">
            This is a description
          </DialogDescription>
        </Dialog>
      );

      expect(screen.getByTestId('dialog-description')).toHaveTextContent('This is a description');
    });

    it('applies custom className', () => {
      render(
        <Dialog>
          <DialogTrigger>Open</DialogTrigger>
          <DialogDescription data-testid="dialog-description" className="custom-description">
            Description
          </DialogDescription>
        </Dialog>
      );

      expect(screen.getByTestId('dialog-description').className).toContain('custom-description');
    });
  });

  describe('complete dialog structure', () => {
    it('renders full dialog with all components', () => {
      render(
        <Dialog open={true}>
          <DialogTrigger data-testid="trigger">Open</DialogTrigger>
          <DialogContent data-testid="content">
            <DialogHeader data-testid="header">
              <DialogTitle data-testid="title">Test Dialog</DialogTitle>
              <DialogDescription data-testid="description">Test description</DialogDescription>
            </DialogHeader>
            <div data-testid="body">Dialog body content</div>
            <DialogFooter data-testid="footer">
              <DialogClose data-testid="close">Close</DialogClose>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      );

      expect(screen.getByTestId('trigger')).toBeInTheDocument();
      expect(screen.getByTestId('content')).toBeInTheDocument();
      expect(screen.getByTestId('header')).toBeInTheDocument();
      expect(screen.getByTestId('title')).toHaveTextContent('Test Dialog');
      expect(screen.getByTestId('description')).toHaveTextContent('Test description');
      expect(screen.getByTestId('body')).toHaveTextContent('Dialog body content');
      expect(screen.getByTestId('footer')).toBeInTheDocument();
      expect(screen.getByTestId('close')).toHaveTextContent('Close');
    });
  });

  describe('accessibility', () => {
    it('trigger has aria-haspopup attribute', () => {
      render(
        <Dialog>
          <DialogTrigger data-testid="trigger">Open</DialogTrigger>
        </Dialog>
      );

      expect(screen.getByTestId('trigger')).toHaveAttribute('aria-haspopup', 'dialog');
    });

    it('trigger has aria-expanded attribute', () => {
      render(
        <Dialog>
          <DialogTrigger data-testid="trigger">Open</DialogTrigger>
        </Dialog>
      );

      expect(screen.getByTestId('trigger')).toHaveAttribute('aria-expanded', 'false');
    });

    it('close button has sr-only text', () => {
      render(
        <Dialog open={true}>
          <DialogContent>
            <DialogTitle>Title</DialogTitle>
            <DialogDescription>Description</DialogDescription>
            Content
          </DialogContent>
        </Dialog>
      );

      const closeText = screen.getByText('Close');
      expect(closeText).toBeInTheDocument();
      expect(closeText.className).toContain('sr-only');
    });
  });

  it('scrolls inside the viewport when it is too tall', () => {
    render(
      <Dialog open>
        <DialogContent>
          <DialogTitle>Title</DialogTitle>
          <DialogDescription>Description</DialogDescription>
        </DialogContent>
      </Dialog>
    );

    expect(screen.getByRole('dialog')).toHaveClass('max-h-[calc(100dvh-2rem)]', 'overflow-y-auto');
  });
});
