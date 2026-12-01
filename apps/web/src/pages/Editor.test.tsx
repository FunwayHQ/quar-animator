import { describe, it, expect } from 'vitest';
import { render, screen } from '../test/utils';
import { Editor } from './Editor';

describe('Editor Page', () => {
  it('renders the complete editor layout', () => {
    render(<Editor />);

    // MenuBar should be present
    expect(screen.getByRole('img', { name: 'Quar Animator' })).toBeInTheDocument();

    // Toolbar should be present
    expect(screen.getByTitle('Selection (V)')).toBeInTheDocument();

    // Canvas should be present
    const canvas = document.querySelector('canvas');
    expect(canvas).toBeInTheDocument();

    // Properties panel should be present
    expect(screen.getByRole('heading', { name: 'Properties' })).toBeInTheDocument();

    // Layers panel should be present
    expect(screen.getByRole('heading', { name: 'Layers' })).toBeInTheDocument();

    // Timeline should be present
    expect(screen.getByTitle('Play/Pause (Space)')).toBeInTheDocument();
  });

  it('renders menu bar with all menus', () => {
    render(<Editor />);

    const menus = ['File', 'Edit', 'View', 'Animation', 'Rigging', 'Export', 'Help'];
    menus.forEach((menu) => {
      expect(screen.getByRole('button', { name: menu })).toBeInTheDocument();
    });
  });

  it('renders toolbar with all tools', () => {
    render(<Editor />);

    const tools = [
      'Selection (V)',
      'Direct Selection (A)',
      'Rectangle (R)',
      'Ellipse (O)',
      'Pen (P)',
      'Brush (B)',
      'Eraser (E)',
      'Text (T)',
      'Bone (J)',
    ];

    tools.forEach((tool) => {
      expect(screen.getByTitle(tool)).toBeInTheDocument();
    });
  });

  it('places the toolbar in the menu bar instead of its own row', () => {
    render(<Editor />);

    const slot = screen.getByTestId('menubar-toolbar');
    expect(slot).toContainElement(screen.getByTitle('Selection (V)'));
    expect(slot).toContainElement(screen.getByTitle('Bone (J)'));
    expect(slot.closest('header')).toContainElement(screen.getByRole('button', { name: 'File' }));
  });

  it('resizes the Layers and Properties panels by their borders on the canvas side', () => {
    render(<Editor />);

    const layers = screen.getByRole('separator', { name: 'Resize the Layers panel' });
    const properties = screen.getByRole('separator', { name: 'Resize the Properties panel' });
    expect(layers.parentElement).toContainElement(screen.getByRole('heading', { name: 'Layers' }));
    expect(properties.parentElement).toContainElement(
      screen.getByRole('heading', { name: 'Properties' })
    );
    // The canvas lies between them
    const canvas = document.querySelector('canvas')!;
    expect(layers.compareDocumentPosition(canvas) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(
      properties.compareDocumentPosition(canvas) & Node.DOCUMENT_POSITION_PRECEDING
    ).toBeTruthy();
  });

  it('renders properties panel with empty state when nothing selected', () => {
    render(<Editor />);

    expect(screen.getByText('Select an object to view properties')).toBeInTheDocument();
  });

  it('renders layers panel with empty state', () => {
    render(<Editor />);

    // LayerPanel shows empty state when no shapes have been drawn
    expect(screen.getByText('No layers yet')).toBeInTheDocument();
  });

  it('renders timeline with playback controls', () => {
    render(<Editor />);

    expect(screen.getByTitle('Go to start (Home)')).toBeInTheDocument();
    expect(screen.getByTitle('Previous frame (,)')).toBeInTheDocument();
    expect(screen.getByTitle('Play/Pause (Space)')).toBeInTheDocument();
    expect(screen.getByTitle('Next frame (.)')).toBeInTheDocument();
    expect(screen.getByTitle('Go to end (End)')).toBeInTheDocument();
  });

  it('renders timeline with time display', () => {
    render(<Editor />);

    expect(screen.getByText('00:00:00')).toBeInTheDocument();
    expect(screen.getByText('00:10:00')).toBeInTheDocument();
  });

  it('renders timeline options', () => {
    render(<Editor />);

    expect(screen.getByTitle('Toggle loop (L)')).toBeInTheDocument();
    expect(
      screen.getByTitle('Onion skin settings (right-click turns it on or off, Shift+O)')
    ).toBeInTheDocument();
  });

  it('shows project name in menu bar', () => {
    render(<Editor />);
    expect(screen.getByText('Untitled Project')).toBeInTheDocument();
  });

  it('renders canvas with coordinate display', () => {
    render(<Editor />);
    expect(screen.getByText(/X:/)).toBeInTheDocument();
    expect(screen.getByText(/Y:/)).toBeInTheDocument();
  });

  it('renders canvas with zoom display', () => {
    render(<Editor />);
    // The canvas and timeline each show their own zoom level.
    expect(screen.getAllByText('100%')).toHaveLength(2);
  });
});
