import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ListField } from '@/admin/components/list-field';

const items = [{ id: 'a' }, { id: 'b' }];

describe('ordered list field', () => {
  it('offers add and remove when the list can change', () => {
    render(<ListField label="Links" items={items} getKey={(i) => i.id} renderItem={(i) => i.id} onAdd={vi.fn()} onRemove={vi.fn()} onMove={vi.fn()} max={5} />);
    expect(screen.getAllByRole('button', { name: /Remove item/ })).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Add' })).toBeInTheDocument();
  });

  it('only reorders a fixed list, with no buttons that do nothing', () => {
    render(<ListField label="Sections" items={items} getKey={(i) => i.id} renderItem={(i) => i.id} onMove={vi.fn()} max={2} />);
    expect(screen.queryByRole('button', { name: /Remove item/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Move item 1 down' })).toBeInTheDocument();
  });
});
