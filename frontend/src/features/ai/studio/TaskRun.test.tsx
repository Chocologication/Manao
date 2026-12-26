import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TaskRun } from './TaskRun';

afterEach(cleanup);

describe('TaskRun', () => {
  it('opens the existing run panel only after the user activates the action', () => {
    const onOpenRunPanel = vi.fn();

    render(<TaskRun onOpenRunPanel={onOpenRunPanel} />);

    const action = screen.getByRole('button', { name: '运行项目' });
    expect(onOpenRunPanel).not.toHaveBeenCalled();
    expect(action).toHaveAttribute('title', expect.stringContaining('打开运行面板'));

    fireEvent.click(action);

    expect(onOpenRunPanel).toHaveBeenCalledTimes(1);
  });

  it('does not open the run panel while disabled', () => {
    const onOpenRunPanel = vi.fn();

    render(<TaskRun onOpenRunPanel={onOpenRunPanel} disabled />);

    const action = screen.getByRole('button', { name: '运行项目' });
    expect(action).toBeDisabled();
    fireEvent.click(action);

    expect(onOpenRunPanel).not.toHaveBeenCalled();
  });
});
