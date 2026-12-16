import classNames from 'classnames';
import { DragDropManager } from 'dnd-core';
import { countBy, keys, pickBy } from 'lodash-es';
import { HTML5toTouch } from 'rdndmb-html5-to-touch';
import React, { ReactElement } from 'react';
import { DndProvider } from 'react-dnd';
import { MultiBackend } from 'react-dnd-multi-backend';
import { v4 as uuid } from 'uuid';
import { useDrop } from 'react-dnd';

import { MosaicContext, MosaicRootActions } from './contextTypes';
import { MosaicRoot } from './MosaicRoot';
import { MosaicZeroState } from './MosaicZeroState';
import { RootDropTargets } from './RootDropTargets';
import { TouchDragPreview } from './TouchDragPreview';
import {
  CreateNode,
  LegacyMosaicNode,
  MosaicChangeMeta,
  MosaicKey,
  MosaicNode,
  MosaicPath,
  MosaicUpdate,
  ResizeOptions,
  TabToolbarRenderer,
  TileRenderer,
  MosaicDragType,
  MosaicDropBehavior,
  TabTitleRenderer,
  TabButtonRenderer,
  TabCanCloseFunction,
  TabToolbarControlsRenderer,
} from './types';
import {
  createExpandUpdate,
  createHideUpdate,
  createRemoveUpdate,
  updateTree,
} from './util/mosaicUpdates';
import {
  convertLegacyToNary,
  getLeaves,
  getNodeAtPath,
  getParentAndChildIndex,
  isSplitNode,
  isTabsNode,
  normalizeMosaicTree,
} from './util/mosaicUtilities';

const DEFAULT_EXPAND_PERCENTAGE = 70;

export interface MosaicBaseProps<T extends MosaicKey> {
  /**
   * Lookup function to convert `T` to a displayable `ReactElement`
   */
  renderTile: TileRenderer<T>;
  /**
   * Lookup function to convert tab title to a displayable `ReactElement`
   */
  renderTabToolbar?: TabToolbarRenderer<T>;
  /**
   * Override the right-hand controls cluster in the default tab bar — the
   * add, split, and remove buttons. Compose from `DefaultAddTabButton`,
   * `TabSplitButton`, `TabRemoveButton`, or your own elements. The library
   * keeps ownership of the tab-group drag handle.
   * Ignored when `renderTabToolbar` is provided.
   */
  renderTabToolbarControls?: TabToolbarControlsRenderer<T>;
  /**
   * Function to render custom tab titles
   */
  renderTabTitle?: TabTitleRenderer<T>;
  /**
   * Custom tab button renderer
   */
  renderTabButton?: TabButtonRenderer<T>;
  /**
   * Function to determine if a tab can be closed
   */
  canClose?: TabCanCloseFunction<T>;

  createNode?: CreateNode<T>;
  /**
   * Called when a user initiates any change to the tree (removing, adding, moving, resizing, etc.)
   * `meta` describes what caused the change, see [[MosaicChangeMeta]].
   */
  onChange?: (
    newNode: MosaicNode<T> | null,
    meta?: MosaicChangeMeta<T>,
  ) => void;
  /**
   * Called when a user completes a change (fires like above except for the interpolation during resizing)
   * `meta` describes what caused the change, see [[MosaicChangeMeta]].
   */
  onRelease?: (
    newNode: MosaicNode<T> | null,
    meta?: MosaicChangeMeta<T>,
  ) => void;
  /**
   * Additional classes to affix to the root element
   * Default: 'mosaic-blueprint-theme'
   */
  className?: string;
  /**
   * Options that control resizing
   * @see: [[ResizeOptions]]
   */
  resize?: ResizeOptions;
  /**
   * View to display when the current value is `null`
   * default: Simple NonIdealState view
   */
  zeroStateView?: ReactElement;
  /**
   * Override the mosaicId passed to `react-dnd` to control how drag and drop works with other components
   * Note: does not support updating after instantiation
   * default: Random UUID
   */
  mosaicId?: string;
  /**
   * Make it possible to use different versions of Blueprint with `mosaic-blueprint-theme`
   * Note: does not support updating after instantiation
   * default: 'bp3'
   */
  blueprintNamespace?: string;
  /**
   * Override the react-dnd provider to allow applications to inject an existing drag and drop context
   */
  dragAndDropManager?: DragDropManager | undefined;
  /**
   * What dropping a window on another window does: `'split'` it along the
   * edge (default), `'swap'` the two windows, or `'split-and-swap'` (edges
   * split, the centre swaps). Windows inside tab groups are not affected.
   */
  dropBehavior?: MosaicDropBehavior;
}

export interface MosaicControlledProps<
  T extends MosaicKey,
> extends MosaicBaseProps<T> {
  /**
   * The tree to render.
   * A legacy binary (`first`/`second`) tree is converted on mount and the
   * converted tree is reported through `onChange` once (without `onRelease`),
   * so the caller can store and pass back the modern n-ary format.
   */
  value: LegacyMosaicNode<T> | MosaicNode<T> | null;
  onChange: (newNode: MosaicNode<T> | null, meta?: MosaicChangeMeta<T>) => void;
}

export interface MosaicUncontrolledProps<
  T extends MosaicKey,
> extends MosaicBaseProps<T> {
  /**
   * The initial tree to render, can be modified by the user
   */
  initialValue: LegacyMosaicNode<T> | MosaicNode<T> | null;
}

export type MosaicProps<T extends MosaicKey> =
  | MosaicControlledProps<T>
  | MosaicUncontrolledProps<T>;

function isUncontrolled<T extends MosaicKey>(
  props: MosaicProps<T>,
): props is Readonly<MosaicUncontrolledProps<T>> {
  return (props as MosaicUncontrolledProps<T>).initialValue != null;
}

export interface MosaicState<T extends MosaicKey> {
  currentNode: MosaicNode<T> | null;
  lastInitialValue: MosaicNode<T> | null;
  mosaicId: string;
}

export class MosaicWithoutDragDropContext<
  T extends MosaicKey = string,
> extends React.PureComponent<MosaicProps<T>, MosaicState<T>> {
  static defaultProps = {
    onChange: () => void 0,
    zeroStateView: <MosaicZeroState />,
    className: 'mosaic-blueprint-theme',
    blueprintNamespace: 'bp5',
  };

  static getDerivedStateFromProps(
    nextProps: Readonly<MosaicProps<MosaicKey>>,
    prevState: MosaicState<MosaicKey>,
  ): Partial<MosaicState<MosaicKey>> | null {
    if (
      nextProps.mosaicId &&
      prevState.mosaicId !== nextProps.mosaicId &&
      process.env.NODE_ENV !== 'production'
    ) {
      throw new Error(
        'Mosaic does not support updating the mosaicId after instantiation',
      );
    }

    if (
      isUncontrolled(nextProps) &&
      nextProps.initialValue !== prevState.lastInitialValue
    ) {
      return {
        lastInitialValue: convertLegacyToNary(nextProps.initialValue),
        currentNode: convertLegacyToNary(nextProps.initialValue),
      };
    }

    return null;
  }

  state: MosaicState<T> = {
    currentNode: null,
    lastInitialValue: null,
    mosaicId: this.props.mosaicId ?? uuid(),
  };

  render() {
    const { className } = this.props;

    return (
      <MosaicContext.Provider
        value={this.getContextValue() as MosaicContext<any>}
      >
        <MosaicRootWithDragDetection className={className}>
          {this.renderTree()}
          {this.props.dropBehavior !== 'swap' && <RootDropTargets />}
          <TouchDragPreview mosaicId={this.state.mosaicId} />
        </MosaicRootWithDragDetection>
      </MosaicContext.Provider>
    );
  }

  private lastControlledValue:
    | LegacyMosaicNode<T>
    | MosaicNode<T>
    | null
    | undefined;
  private convertedControlledValue: MosaicNode<T> | null = null;
  private lastMigratedLegacyValue:
    | LegacyMosaicNode<T>
    | MosaicNode<T>
    | null
    | undefined;

  componentDidMount() {
    this.migrateLegacyControlledValue();
  }

  componentDidUpdate() {
    this.migrateLegacyControlledValue();
  }

  private getRoot(): MosaicNode<T> | null {
    if (isUncontrolled(this.props)) {
      return this.state.currentNode;
    }
    // One-slot cache keyed on the value reference: legacy trees would
    // otherwise be deep-converted on every call (getRoot runs several times
    // per window per render), each time with a fresh identity.
    const { value } = this.props;
    if (value !== this.lastControlledValue) {
      this.lastControlledValue = value;
      this.convertedControlledValue = convertLegacyToNary(value);
    }
    return this.convertedControlledValue;
  }

  /**
   * When a controlled caller passes a legacy (binary `first`/`second`) tree,
   * report the converted tree through `onChange` so the caller can store the
   * modern format and pass it back. This is a migration event, not a user
   * gesture, so `onRelease` is not fired. Guarded per input reference so a
   * caller that ignores the emit is neither spammed nor able to loop.
   */
  private migrateLegacyControlledValue() {
    if (isUncontrolled(this.props)) {
      return;
    }
    const { value } = this.props;
    const converted = this.getRoot();
    // convertLegacyToNary returns modern input by reference, so a changed
    // identity means exactly "the input was legacy".
    if (converted !== value && this.lastMigratedLegacyValue !== value) {
      this.lastMigratedLegacyValue = value;
      this.props.onChange!(converted, { type: 'migrate' });
    }
  }

  private updateRoot = (
    updates: MosaicUpdate<T>[],
    modifiers?: {
      suppressOnRelease?: boolean;
      suppressOnChange?: boolean;
      shouldNormalize?: boolean;
      meta?: MosaicChangeMeta<T>;
    },
  ) => {
    const meta = modifiers?.meta ?? { type: 'update' };
    modifiers = {
      shouldNormalize: modifiers?.shouldNormalize ?? false,
      suppressOnRelease: modifiers?.suppressOnRelease ?? false,
      suppressOnChange: modifiers?.suppressOnChange ?? false,
    };
    const currentNode = this.getRoot() || ({} as MosaicNode<T>);

    const updatedNode = modifiers.shouldNormalize
      ? normalizeMosaicTree(updateTree(currentNode, updates))
      : updateTree(currentNode, updates);

    this.replaceRoot(
      updatedNode,
      meta,
      modifiers.suppressOnRelease,
      modifiers.suppressOnChange,
    );
  };

  private replaceRoot = (
    currentNode: MosaicNode<T> | null,
    meta: MosaicChangeMeta<T>,
    suppressOnRelease = false,
    suppressOnChange = false,
  ) => {
    if (!suppressOnChange) {
      this.props.onChange!(currentNode, meta);
    }
    if (!suppressOnRelease && this.props.onRelease) {
      this.props.onRelease(currentNode, meta);
    }

    if (isUncontrolled(this.props)) {
      this.setState({ currentNode });
    }
  };

  private actions: MosaicRootActions<T> = {
    updateTree: this.updateRoot,
    remove: (path: MosaicPath) => {
      const root = this.getRoot();
      const node = getNodeAtPath(root, path);
      const meta: MosaicChangeMeta<T> =
        node == null ? { type: 'update' } : { type: 'remove', path, node };
      if (path.length === 0) {
        this.replaceRoot(null, meta);
      } else {
        this.updateRoot([createRemoveUpdate(root, path)], {
          shouldNormalize: true,
          meta,
        });
      }
    },
    expand: (
      path: MosaicPath,
      percentage: number = DEFAULT_EXPAND_PERCENTAGE,
    ) =>
      this.updateRoot([createExpandUpdate<T>(path, percentage)], {
        meta: { type: 'expand', path, percentage },
      }),
    getRoot: () => this.getRoot()!,
    hide: (path: MosaicPath, suppressOnChange = false) => {
      // `hide` fires at the start of a drag to collapse the source tile. It is a
      // transient, in-progress change, not a committed one, so it must never
      // trigger onRelease — that only fires once the drag is dropped/released.
      this.updateRoot([createHideUpdate<T>(this.getRoot(), path)], {
        suppressOnChange,
        suppressOnRelease: true,
        meta: { type: 'drag-start', path },
      });
    },
    show: (path: MosaicPath, suppressOnChange = false) => {
      // `show` only fires to restore a node when a drag is cancelled. Like
      // `hide`, it is a transient drag-lifecycle operation, not a committed
      // change, so it must never trigger onRelease.
      // To show a hidden node, we need to restore its split percentage
      // For split nodes, we restore equal percentages
      // For tab nodes, we make sure the tab is visible (already handled by hide logic)
      const root = this.getRoot();
      if (!root || path.length === 0) {
        return; // Nothing to show
      }

      const parentInfo = getParentAndChildIndex(root, path);
      if (!parentInfo) {
        return; // No parent found
      }

      const { parent } = parentInfo;

      if (isSplitNode(parent)) {
        // Restore equal percentages for all children
        const equalPercentage = 100 / parent.children.length;
        const newPercentages = Array(parent.children.length).fill(
          equalPercentage,
        );

        this.updateRoot(
          [
            {
              path: path.slice(0, -1), // Parent path
              spec: {
                splitPercentages: { $set: newPercentages },
              },
            },
          ],
          {
            suppressOnChange,
            suppressOnRelease: true,
            meta: { type: 'drag-cancel', path },
          },
        );
      }
      // For tab nodes, the hide operation just changes active tab, so no need to restore
    },
    createNode: this.props.createNode,
    addTab: (path: MosaicPath, ...args: any[]): Promise<void> => {
      const { createNode } = this.props;
      if (createNode == null) {
        return Promise.reject(
          new Error('addTab requires `createNode` to be defined on Mosaic'),
        );
      }
      return Promise.resolve(createNode(...args)).then((newNode) => {
        if (typeof newNode !== 'string' && typeof newNode !== 'number') {
          console.error(
            'createNode() for addTab must return a MosaicKey (string or number).',
          );
          return;
        }
        const root = this.getRoot();
        if (root == null) return;
        const node = getNodeAtPath(root, path);
        if (node == null) {
          console.error('addTab called on an invalid path.');
          return;
        }
        if (isTabsNode(node)) {
          this.updateRoot(
            [
              {
                path,
                spec: {
                  tabs: { $push: [newNode] },
                  activeTabIndex: { $set: node.tabs.length },
                },
              },
            ],
            {
              shouldNormalize: true,
              meta: { type: 'tab-add', path, tab: newNode },
            },
          );
          return;
        }
        if (isSplitNode(node)) {
          console.error(
            'addTab cannot target a split node; pick a leaf or a tabs node.',
          );
          return;
        }
        this.actions.replaceWith(
          path,
          {
            type: 'tabs',
            tabs: [node, newNode],
            activeTabIndex: 1,
          },
          { type: 'tab-add', path, tab: newNode },
        );
      });
    },
    removeTab: (path: MosaicPath, index: number): void => {
      const root = this.getRoot();
      if (!root) return;
      const node = getNodeAtPath(root, path);
      if (!isTabsNode(node)) {
        console.error('removeTab called on a path that is not a tabs node.');
        return;
      }
      if (index < 0 || index >= node.tabs.length) {
        console.error(`removeTab index ${index} is out of range.`);
        return;
      }
      const newTabs = node.tabs.filter((_, i) => i !== index);
      let newActiveTabIndex = node.activeTabIndex;
      if (index === node.activeTabIndex) {
        newActiveTabIndex = Math.max(0, index - 1);
      } else if (index < node.activeTabIndex) {
        newActiveTabIndex = node.activeTabIndex - 1;
      }
      this.updateRoot(
        [
          {
            path,
            spec: {
              tabs: { $set: newTabs },
              activeTabIndex: { $set: newActiveTabIndex },
            },
          },
        ],
        {
          shouldNormalize: true,
          meta: { type: 'tab-remove', path, index, tab: node.tabs[index] },
        },
      );
    },
    replaceWith: (
      path: MosaicPath,
      newNode: MosaicNode<T>,
      meta?: MosaicChangeMeta<T>,
    ) =>
      this.updateRoot(
        [
          {
            path,
            spec: {
              $set: newNode,
            },
          },
        ],
        {
          meta: meta ?? {
            type: 'replace',
            path,
            node: newNode,
            previous: getNodeAtPath(this.getRoot(), path),
          },
        },
      ),
  };

  private childContext: MosaicContext<T> = {
    mosaicActions: this.actions,
    mosaicId: this.state.mosaicId,
    blueprintNamespace: this.props.blueprintNamespace!,
    dropBehavior: this.props.dropBehavior,
  };

  // Keeps the context object stable unless `dropBehavior` changes, so
  // consumers only re-render when there is something new to read.
  private getContextValue(): MosaicContext<T> {
    if (this.childContext.dropBehavior !== this.props.dropBehavior) {
      this.childContext = {
        ...this.childContext,
        dropBehavior: this.props.dropBehavior,
      };
    }
    return this.childContext;
  }

  private renderTree() {
    const root = this.getRoot();
    this.validateTree(root);
    if (root === null || root === undefined) {
      return this.props.zeroStateView!;
    } else {
      const { renderTile, resize } = this.props;
      return (
        <MosaicRoot
          root={root}
          renderTile={renderTile}
          renderTabToolbar={this.props.renderTabToolbar}
          renderTabToolbarControls={this.props.renderTabToolbarControls}
          resize={resize}
          renderTabTitle={this.props.renderTabTitle}
          renderTabButton={this.props.renderTabButton}
          canClose={this.props.canClose}
        />
      );
    }
  }

  private validateTree(node: MosaicNode<T> | null) {
    if (process.env.NODE_ENV !== 'production') {
      const duplicates = keys(pickBy(countBy(getLeaves(node)), (n) => n > 1));

      if (duplicates.length > 0) {
        throw new Error(
          `Duplicate IDs [${duplicates.join(', ')}] detected. Mosaic does not support leaves with the same ID`,
        );
      }
    }
  }
}

// Component to detect dragging and apply class to root
function MosaicRootWithDragDetection({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  const [{ isDragging }] = useDrop({
    accept: MosaicDragType.WINDOW,
    collect: (monitor) => ({
      isDragging:
        monitor.getItem() !== null &&
        monitor.getItemType() === MosaicDragType.WINDOW,
    }),
  });

  return (
    <div
      className={classNames(className, 'mosaic mosaic-drop-target', {
        '-dragging': isDragging,
      })}
    >
      {children}
    </div>
  );
}

/**
 * How far a finger has to move before a touch becomes a drag. With the touch
 * backend's default of 0, the first pixel of jitter starts a drag, so taps on
 * toolbar buttons get swallowed and a tab can't tell a swipe from a drag.
 */
export const MOSAIC_TOUCH_SLOP_PX = 10;

const DND_BACKEND_OPTIONS: typeof HTML5toTouch = {
  ...HTML5toTouch,
  backends: HTML5toTouch.backends.map((backend) =>
    backend.id === 'touch'
      ? {
          ...backend,
          options: {
            ...(backend.options as Record<string, unknown> | undefined),
            touchSlop: MOSAIC_TOUCH_SLOP_PX,
          },
        }
      : backend,
  ),
};

export class Mosaic<T extends MosaicKey = string> extends React.PureComponent<
  MosaicProps<T>
> {
  render() {
    return (
      <DndProvider
        backend={MultiBackend}
        options={DND_BACKEND_OPTIONS}
        context={window}
        {...(this.props.dragAndDropManager && {
          manager: this.props.dragAndDropManager,
        })}
      >
        <MosaicWithoutDragDropContext<T> {...this.props} />
      </DndProvider>
    );
  }
}
