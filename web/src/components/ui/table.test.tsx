/**
 * Tests for table components.
 *
 * Tests table wrapper components that provide semantic HTML table elements.
 */

import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import {
  Table,
  TableHeader,
  TableBody,
  TableFooter,
  TableHead,
  TableRow,
  TableCell,
  TableCaption,
} from './table';

describe('Table', () => {
  describe('Table (root)', () => {
    it('applies custom className', () => {
      render(
        <Table data-testid="table" className="custom-table">
          <tbody>
            <tr>
              <td>Cell</td>
            </tr>
          </tbody>
        </Table>
      );

      expect(screen.getByTestId('table').className).toContain('custom-table');
    });
  });

  describe('TableHeader', () => {
    it('applies custom className', () => {
      render(
        <Table>
          <TableHeader data-testid="table-header" className="custom-header">
            <tr>
              <th>Header</th>
            </tr>
          </TableHeader>
        </Table>
      );

      expect(screen.getByTestId('table-header').className).toContain('custom-header');
    });
  });

  describe('TableBody', () => {
    it('applies custom className', () => {
      render(
        <Table>
          <TableBody data-testid="table-body" className="custom-body">
            <tr>
              <td>Cell</td>
            </tr>
          </TableBody>
        </Table>
      );

      expect(screen.getByTestId('table-body').className).toContain('custom-body');
    });
  });

  describe('TableFooter', () => {
    it('applies custom className', () => {
      render(
        <Table>
          <TableFooter data-testid="table-footer" className="custom-footer">
            <tr>
              <td>Footer</td>
            </tr>
          </TableFooter>
        </Table>
      );

      expect(screen.getByTestId('table-footer').className).toContain('custom-footer');
    });

    it('renders footer content', () => {
      render(
        <Table>
          <TableFooter data-testid="table-footer">
            <tr>
              <td>Total: 100</td>
            </tr>
          </TableFooter>
        </Table>
      );

      expect(screen.getByTestId('table-footer')).toHaveTextContent('Total: 100');
    });
  });

  describe('TableRow', () => {
    it('applies custom className', () => {
      render(
        <Table>
          <TableBody>
            <TableRow data-testid="table-row" className="custom-row">
              <td>Cell</td>
            </TableRow>
          </TableBody>
        </Table>
      );

      expect(screen.getByTestId('table-row').className).toContain('custom-row');
    });

    it('has hover and transition styling', () => {
      render(
        <Table>
          <TableBody>
            <TableRow data-testid="table-row">
              <td>Cell</td>
            </TableRow>
          </TableBody>
        </Table>
      );

      const row = screen.getByTestId('table-row');
      expect(row.className).toContain('hover:bg-muted/50');
      expect(row.className).toContain('transition-colors');
    });
  });

  describe('TableHead', () => {
    it('applies custom className', () => {
      render(
        <Table>
          <TableHeader>
            <tr>
              <TableHead data-testid="table-head" className="custom-head">
                Header
              </TableHead>
            </tr>
          </TableHeader>
        </Table>
      );

      expect(screen.getByTestId('table-head').className).toContain('custom-head');
    });

    it('keeps its text on one line', () => {
      render(
        <Table>
          <TableHeader>
            <tr>
              <TableHead data-testid="table-head">Header</TableHead>
            </tr>
          </TableHeader>
        </Table>
      );

      const head = screen.getByTestId('table-head');
      expect(head.className).toContain('whitespace-nowrap');
    });
  });

  describe('TableCell', () => {
    it('applies custom className', () => {
      render(
        <Table>
          <TableBody>
            <tr>
              <TableCell data-testid="table-cell" className="custom-cell">
                Content
              </TableCell>
            </tr>
          </TableBody>
        </Table>
      );

      expect(screen.getByTestId('table-cell').className).toContain('custom-cell');
    });

    it('keeps its text on one line', () => {
      render(
        <Table>
          <TableBody>
            <tr>
              <TableCell data-testid="table-cell">Content</TableCell>
            </tr>
          </TableBody>
        </Table>
      );

      const cell = screen.getByTestId('table-cell');
      expect(cell.className).toContain('whitespace-nowrap');
    });
  });

  describe('TableCaption', () => {
    it('applies custom className', () => {
      render(
        <Table>
          <TableCaption data-testid="table-caption" className="custom-caption">
            Table description
          </TableCaption>
          <TableBody>
            <tr>
              <td>Cell</td>
            </tr>
          </TableBody>
        </Table>
      );

      expect(screen.getByTestId('table-caption').className).toContain('custom-caption');
    });

    it('renders caption content', () => {
      render(
        <Table>
          <TableCaption data-testid="table-caption">List of all users in the system</TableCaption>
          <TableBody>
            <tr>
              <td>Cell</td>
            </tr>
          </TableBody>
        </Table>
      );

      expect(screen.getByTestId('table-caption')).toHaveTextContent(
        'List of all users in the system'
      );
    });
  });

  describe('complete table structure', () => {
    it('renders full table with all components', () => {
      render(
        <Table data-testid="complete-table">
          <TableCaption>User data table</TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Email</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow>
              <TableCell>John Doe</TableCell>
              <TableCell>john@example.com</TableCell>
            </TableRow>
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell>Total</TableCell>
              <TableCell>1 user</TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      );

      const table = screen.getByRole('table', { name: 'User data table' });
      expect(table).toBe(screen.getByTestId('complete-table'));
      const [header, body, footer] = within(table).getAllByRole('rowgroup');
      expect(
        within(header)
          .getAllByRole('columnheader')
          .map((cell) => cell.textContent)
      ).toEqual(['Name', 'Email']);
      expect(within(body).getByRole('row', { name: 'John Doe john@example.com' })).toBeVisible();
      expect(
        within(footer)
          .getAllByRole('cell')
          .map((cell) => cell.textContent)
      ).toEqual(['Total', '1 user']);
    });

    it('renders without caption or footer', () => {
      render(
        <Table data-testid="simple-table">
          <TableHeader>
            <TableRow>
              <TableHead>Column</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow>
              <TableCell>Data</TableCell>
            </TableRow>
          </TableBody>
        </Table>
      );

      expect(screen.getByTestId('simple-table')).toBeInTheDocument();
      expect(screen.getByText('Column')).toBeInTheDocument();
      expect(screen.getByText('Data')).toBeInTheDocument();
    });
  });

  describe('cn() utility (className composition)', () => {
    it('merges base classes with custom className on TableFooter', () => {
      render(
        <Table>
          <TableFooter data-testid="table-footer" className="custom">
            <tr>
              <td>Footer</td>
            </tr>
          </TableFooter>
        </Table>
      );

      const footer = screen.getByTestId('table-footer');
      expect(footer.className).toContain('bg-muted/50');
      expect(footer.className).toContain('border-t');
      expect(footer.className).toContain('custom');
    });

    it('merges base classes with custom className on TableCaption', () => {
      render(
        <Table>
          <TableCaption data-testid="table-caption" className="custom">
            Caption
          </TableCaption>
          <TableBody>
            <tr>
              <td>Cell</td>
            </tr>
          </TableBody>
        </Table>
      );

      const caption = screen.getByTestId('table-caption');
      expect(caption.className).toContain('text-muted-foreground');
      expect(caption.className).toContain('mt-4');
      expect(caption.className).toContain('custom');
    });
  });
});
