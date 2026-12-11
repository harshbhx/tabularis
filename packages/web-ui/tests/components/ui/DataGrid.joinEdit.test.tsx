import {fireEvent, render, screen} from '@testing-library/react';
import type {ComponentProps} from 'react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {DataGrid} from '@/components/ui/DataGrid';
import type {JoinEditGridBinding} from '@/utils/columnEditability';

// Editing a JOIN result (#690): the editable columns of several tables in one
// grid, with a lock icon on the others. The grid's own behaviour is covered in
// DataGrid.test.tsx; these tests share its mocks.

vi.mock('lucide-react', async (importOriginal) => await importOriginal());

const {
    showToastMock,
    translationMock,
    scrollToIndexMock,
    virtualizerRenderControl,
    databaseControl,
    settingsControl,
} = vi.hoisted(() => ({
    showToastMock: vi.fn(),
    translationMock: vi.fn((key: string, options?: Record<string, unknown>) =>
        options ? `${key} ${JSON.stringify(options)}` : key,
    ),
    scrollToIndexMock: vi.fn(),
    // Lets a test simulate a virtualized grid that renders only some of
    // its rows, so the editor's cell can be mounted away.
    virtualizerRenderControl: {renderedIndexes: null as number[] | null},
    // The driver the grid's connection speaks, when a test needs one.
    databaseControl: {driver: null as string | null},
    // The grid settings a test needs, when the default is not enough.
    settingsControl: {resultGridDensity: null as string | null},
}));

vi.mock('@/hooks/useDatabase', () => ({
    useDatabase: () => ({
        activeSchema: null,
        connections: [],
        getConnectionData: vi.fn(),
        activeDriver: databaseControl.driver,
    }),
}));
vi.mock('@/hooks/useAlert', () => ({useAlert: () => ({showAlert: vi.fn()})}));
vi.mock('@/hooks/useTabularisClient', () => ({useTabularisClient: () => ({call: vi.fn()})}));
vi.mock('@/hooks/usePlatformCapabilities', () => ({usePlatformCapabilities: () => ({})}));
vi.mock('@/platform/secondaryWindowSessions', () => ({
    getJsonViewerSessionHost: () => ({open: vi.fn()}),
}));
vi.mock('@/hooks/useToast', () => ({useToast: () => ({showToast: showToastMock})}));
vi.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: translationMock,
        i18n: {language: 'en', changeLanguage: vi.fn()},
    }),
    initReactI18next: {type: '3rdParty', init: vi.fn()},
}));
vi.mock('@/hooks/useSettings', () => ({
    useSettings: () => ({
        settings: settingsControl.resultGridDensity
            ? {resultGridDensity: settingsControl.resultGridDensity}
            : {},
    }),
}));
vi.mock('@/hooks/useRightSidebar', () => ({
    useRightSidebar: () => ({
        isOpen: false,
        activePanel: null,
        rowEditorData: null,
        isPinned: false,
        openRowEditor: vi.fn(),
        updateRowEditorData: vi.fn(),
        close: vi.fn(),
        toggle: vi.fn(),
        setActivePanel: vi.fn(),
        togglePin: vi.fn(),
        onChangeRef: {current: null},
    }),
}));
vi.mock('@tauri-apps/api/event', () => ({listen: vi.fn().mockResolvedValue(vi.fn())}));
// JSDOM has no layout: render every row.
vi.mock('@tanstack/react-virtual', () => ({
    useVirtualizer: ({count}: {count: number}) => {
        const indexes =
            virtualizerRenderControl.renderedIndexes ??
            Array.from({length: count}, (_, index) => index);
        const items = indexes.map((index) => ({
            index,
            key: index,
            start: index * 35,
            end: (index + 1) * 35,
            size: 35,
        }));
        return {
            getVirtualItems: () => items,
            getTotalSize: () => count * 35,
            scrollToIndex: scrollToIndexMock,
            scrollToOffset: vi.fn(),
        };
    },
}));
vi.stubGlobal(
    'ResizeObserver',
    class {
        observe() {}
        unobserve() {}
        disconnect() {}
    },
);

afterEach(() => {
    showToastMock.mockClear();
    translationMock.mockClear();
    scrollToIndexMock.mockClear();
    virtualizerRenderControl.renderedIndexes = null;
    databaseControl.driver = null;
    settingsControl.resultGridDensity = null;
});

// SELECT o.id, o.total, c.id, c.name FROM orders o LEFT JOIN customers c ...
// The grid labels the repeated "id" column "id (2)".
const COLUMNS = ['id', 'total', 'id (2)', 'name'];
const ROWS = [
    [1, '10.50', 7, 'Ann'],
    [2, '20.00', null, null],
];
const metadata = (name: string, extra: Record<string, unknown> = {}) => ({
    name,
    data_type: 'varchar(50)',
    is_pk: false,
    is_nullable: true,
    is_auto_increment: false,
    ...extra,
});
const METADATA = [
    metadata('id', {data_type: 'integer', is_pk: true, is_generated: true}),
    metadata('total'),
    metadata('id (2)', {data_type: 'integer', is_pk: true, is_generated: true}),
    metadata('name'),
];

// The primary keys are locked; a cell of `customers` is locked in a row with no customer.
const JOIN_EDIT: JoinEditGridBinding = {
    lockedColumns: new Map([
        ['id', 'Primary key of "orders"'],
        ['id (2)', 'Primary key of "customers"'],
    ]),
    isCellLocked: (rowIndex, columnLabel) =>
        columnLabel === 'id' ||
        columnLabel === 'id (2)' ||
        (columnLabel === 'name' && ROWS[rowIndex][2] === null),
};

function renderJoinGrid(props: Partial<ComponentProps<typeof DataGrid>> = {}) {
    const view = render(
        <DataGrid
            columns={COLUMNS}
            data={ROWS}
            joinEdit={JOIN_EDIT}
            pkColumns={['id', 'id (2)']}
            isKeyless={false}
            columnMetadata={METADATA}
            selectedRows={new Set()}
            onSelectionChange={vi.fn()}
            {...props}
        />,
    );
    const grid = view.container.querySelector<HTMLElement>('div[tabindex="0"]')!;
    const cell = (rowIndex: number, colIndex: number) =>
        view.container.querySelector<HTMLElement>(
            `td[data-row-index="${rowIndex}"][data-col-index="${colIndex}"]`,
        )!;
    const header = (colIndex: number) =>
        view.container.querySelector<HTMLElement>(`th[data-col-index="${colIndex}"]`)!;
    const bulkEditor = () =>
        view.container.querySelector<HTMLInputElement>('input[data-bulk-edit]');
    return {...view, grid, cell, header, bulkEditor};
}

describe('DataGrid join result editing (#690)', () => {
    it('shows a lock icon with the reason on locked columns only', () => {
        const {header} = renderJoinGrid();

        expect(header(0).querySelector('[role="img"]')).toHaveAttribute(
            'title',
            'Primary key of "orders"',
        );
        expect(header(2).querySelector('[role="img"]')).toHaveAttribute(
            'title',
            'Primary key of "customers"',
        );
        expect(header(1).querySelector('[role="img"]')).toBeNull();
        expect(header(3).querySelector('[role="img"]')).toBeNull();
    });

    it('shows the lock icon in the transposed layout too', () => {
        const {container} = renderJoinGrid({transposed: true});

        expect(container.querySelectorAll('[role="img"][title]')).toHaveLength(2);
    });

    it('stays as before without a join binding', () => {
        const {container} = renderJoinGrid({joinEdit: undefined});

        expect(container.querySelector('[role="img"]')).toBeNull();
    });

    it('opens the editor on an editable cell', () => {
        const {cell} = renderJoinGrid({onPendingChange: vi.fn()});

        fireEvent.doubleClick(cell(0, 3));

        expect(document.querySelector('textarea')).not.toBeNull();
    });

    it('does not open the editor on a locked column', () => {
        const {cell} = renderJoinGrid({onPendingChange: vi.fn()});

        fireEvent.doubleClick(cell(0, 0));
        fireEvent.doubleClick(cell(0, 2));

        expect(document.querySelector('textarea')).toBeNull();
    });

    it('does not open the editor on the cell of a table with no row (LEFT JOIN)', () => {
        const {cell} = renderJoinGrid({onPendingChange: vi.fn()});

        fireEvent.doubleClick(cell(1, 3));
        expect(document.querySelector('textarea')).toBeNull();

        // The same column is editable where the customer exists.
        fireEvent.doubleClick(cell(0, 3));
        expect(document.querySelector('textarea')).not.toBeNull();
    });

    it('stages a typed value under the row identity of every editable table', () => {
        const onPendingChange = vi.fn();
        const {grid, cell, bulkEditor} = renderJoinGrid({onPendingChange});

        fireEvent.click(cell(0, 3));
        fireEvent.keyDown(grid, {key: 'X'});
        fireEvent.keyDown(bulkEditor()!, {key: 'Enter'});

        expect(onPendingChange).toHaveBeenCalledTimes(1);
        expect(onPendingChange).toHaveBeenCalledWith({id: 1, 'id (2)': 7}, 'name', 'X');
    });

    it('stages nothing for a locked column', () => {
        const onPendingChange = vi.fn();
        const {grid, cell, bulkEditor} = renderJoinGrid({onPendingChange});

        fireEvent.click(cell(0, 0));
        fireEvent.keyDown(grid, {key: 'X'});

        expect(bulkEditor()).toBeNull();
        expect(onPendingChange).not.toHaveBeenCalled();
    });

    it('stages nothing for the cell of a table with no row', () => {
        const onPendingChange = vi.fn();
        const {grid, cell, bulkEditor} = renderJoinGrid({onPendingChange});

        fireEvent.click(cell(1, 3));
        fireEvent.keyDown(grid, {key: 'X'});
        const editor = bulkEditor();
        if (editor) fireEvent.keyDown(editor, {key: 'Enter'});

        expect(onPendingChange).not.toHaveBeenCalled();
    });

    it('offers no row insert, duplicate or delete on a join result', () => {
        const {cell} = renderJoinGrid({
            onPendingChange: vi.fn(),
            onMarkForDeletion: vi.fn(),
            onDuplicateRow: vi.fn(),
        });

        fireEvent.contextMenu(cell(0, 1));

        expect(screen.queryByText('dataGrid.deleteRow')).toBeNull();
        expect(screen.queryByText('dataGrid.duplicateRow')).toBeNull();
        expect(screen.queryByText('contextMenu.openSidebar')).toBeNull();
        expect(screen.getByText('dataGrid.revertSelected')).toBeInTheDocument();
    });

    it('offers value shortcuts on an editable cell but not on a locked one', () => {
        const {cell} = renderJoinGrid({
            onPendingChange: vi.fn(),
            nullableColumns: ['total', 'name'],
        });

        fireEvent.contextMenu(cell(0, 3));
        expect(screen.getByText('dataGrid.setNull')).toBeInTheDocument();
        fireEvent.keyDown(document, {key: 'Escape'});
        fireEvent.contextMenu(cell(1, 3));

        expect(screen.queryByText('dataGrid.setNull')).toBeNull();
    });

    it('does not offer SQL UPDATE for a join result', () => {
        const {cell} = renderJoinGrid({onPendingChange: vi.fn()});

        fireEvent.contextMenu(cell(0, 1));

        expect(screen.queryByText('dataGrid.copyAsSqlUpdate')).toBeNull();
        expect(
            screen.getByText((text) => text.startsWith('dataGrid.copyAsSqlUpdateUnavailable')),
        ).toBeInTheDocument();
    });
});
