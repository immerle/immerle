import { useConfirm } from './confirm';

const ask = (onConfirm: () => void) =>
  useConfirm.getState().ask({ title: 'Delete?', confirmLabel: 'Delete', onConfirm });

test('runs the action once, and only when accepted', () => {
  const action = jest.fn();

  ask(action);
  useConfirm.getState().settle(false);
  expect(action).not.toHaveBeenCalled();
  expect(useConfirm.getState().request).toBeNull();

  ask(action);
  useConfirm.getState().settle(true);
  useConfirm.getState().settle(true); // double click
  expect(action).toHaveBeenCalledTimes(1);
});
