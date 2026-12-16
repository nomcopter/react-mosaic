import React, { useContext, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';

import { Mosaic } from './Mosaic';
import { MosaicWindow } from './MosaicWindow';
import { MosaicContext, MosaicRootActions } from './contextTypes';
import { MosaicNode } from './types';

// jsdom has no DataTransfer, and the HTML5 backend touches it on every event
function createDataTransfer() {
  const data: Record<string, string> = {};
  return {
    dropEffect: 'move',
    effectAllowed: 'all',
    files: [],
    items: [],
    types: [] as string[],
    setData: (type: string, value: string) => {
      data[type] = value;
    },
    getData: (type: string) => data[type] ?? '',
    clearData: () => undefined,
    setDragImage: () => undefined,
  };
}

function query(root: ParentNode, selector: string): Element {
  const element = root.querySelector(selector);
  if (element == null) {
    throw new Error(`No element matches ${selector}`);
  }
  return element;
}

const flush = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
  });

async function dragAndDrop(source: Element, target: Element) {
  const dataTransfer = createDataTransfer();
  fireEvent.dragStart(source, { dataTransfer });
  await flush();
  fireEvent.dragEnter(target, { dataTransfer });
  fireEvent.dragOver(target, { dataTransfer });
  fireEvent.drop(target, { dataTransfer });
  fireEvent.dragEnd(source, { dataTransfer });
  await flush();
}

const windowOf = (container: HTMLElement, key: number): Element => {
  const match = Array.from(
    container.querySelectorAll('.mosaic-root .mosaic-window'),
  ).find(
    (w) => w.querySelector('.mosaic-window-title')?.textContent === String(key),
  );
  if (match == null) {
    throw new Error(`No window ${key}`);
  }
  return match;
};

function renderControlled(initial: MosaicNode<number>, createdKey = 9) {
  const onRelease = vi.fn();
  const createNode = () => createdKey;
  let actions: MosaicRootActions<number> | undefined;

  function CaptureActions() {
    actions = useContext(MosaicContext)
      .mosaicActions as MosaicRootActions<number>;
    return null;
  }

  function App() {
    const [value, setValue] = useState<MosaicNode<number> | null>(initial);
    return (
      <Mosaic<number>
        value={value}
        onChange={setValue}
        onRelease={onRelease}
        createNode={createNode}
        renderTile={(id, path) => (
          <MosaicWindow<number>
            title={String(id)}
            path={path}
            createNode={createNode}
          >
            <CaptureActions />
          </MosaicWindow>
        )}
      />
    );
  }

  return { ...render(<App />), onRelease, getActions: () => actions! };
}

describe('Mosaic with a panel whose key is 0', () => {
  afterEach(() => {
    cleanup();
  });

  it.each<[string, MosaicNode<number>[], number, unknown]>([
    ['in a two-window split', [0, 1], 1, { children: [0, 1] }],
    [
      'in a larger split',
      [0, 1, 2],
      2,
      { direction: 'row', children: [{ children: [0, 2] }, 1] },
    ],
  ])('splits it when a window is dropped on it %s', async (_name, ...args) => {
    const [children, dragged, expected] = args;
    const { container, onRelease } = renderControlled({
      type: 'split',
      direction: 'row',
      children,
    });
    await flush();

    await dragAndDrop(
      query(
        windowOf(container, dragged),
        '.mosaic-window-title[draggable="true"]',
      ),
      query(windowOf(container, 0), '.drop-target.bottom'),
    );

    expect(onRelease).toHaveBeenCalledTimes(1);
    expect(onRelease.mock.calls[0][0]).toMatchObject(expected as object);
  });

  it('splits it with the window split button', async () => {
    const { container, onRelease } = renderControlled({
      type: 'split',
      direction: 'row',
      children: [0, 1],
    });

    fireEvent.click(query(windowOf(container, 0), '[title="Split Window"]'));
    await flush();

    expect(onRelease.mock.calls[0]?.[0]).toMatchObject({
      children: [{ type: 'split', children: [0, 9] }, 1],
    });
  });

  it('turns it into a tab group with addTab when it is the only panel', async () => {
    const { getActions, onRelease } = renderControlled(0);

    await act(() => getActions().addTab([]));

    expect(onRelease.mock.calls[0]?.[0]).toEqual({
      type: 'tabs',
      tabs: [0, 9],
      activeTabIndex: 1,
    });
  });

  it('can be created with the split button of a tab group', async () => {
    const group: MosaicNode<number> = {
      type: 'tabs',
      tabs: [1, 2],
      activeTabIndex: 0,
    };
    const { container, onRelease } = renderControlled(group, 0);

    fireEvent.click(query(container, '[title="Split Tab Group"]'));
    await flush();

    expect(onRelease.mock.calls[0]?.[0]).toMatchObject({
      type: 'split',
      children: [group, 0],
    });
  });
});
