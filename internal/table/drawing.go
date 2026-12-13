package table

import (
	"fmt"
	"slices"
	"sort"

	"github.com/njdaniel/chartroom/internal/eventlog"
)

// Drawing event types (ADR-007). Like the M0 types, their payloads are part
// of the saved-game format.
const (
	TypeDrawingAdded    = "drawing.added"
	TypeDrawingRemoved  = "drawing.removed"
	TypeDrawingRestored = "drawing.restored"
)

// Drawing kinds.
const (
	DrawPen     = "pen"
	DrawLine    = "line"
	DrawArrow   = "arrow"
	DrawRect    = "rect"
	DrawEllipse = "ellipse"
	DrawText    = "text"
)

// Why a drawing event happened. The fold keeps each seat's undo history
// from these, so it is rebuilt from the log like everything else.
const (
	CauseDraw  = "draw"
	CauseErase = "erase"
	CauseUndo  = "undo"
	CauseRedo  = "redo"
)

// HistoryLimit is how many drawing actions each seat can undo.
const HistoryLimit = 100

// Shape is a drawing's content, as the intent gives it. Coordinates are
// inches; Points has the count its Kind needs (ADR-007).
type Shape struct {
	Kind    string       `json:"kind"`
	Points  [][2]float64 `json:"points"`
	Color   string       `json:"color"`
	WidthIn float64      `json:"width_in"`
	Fill    string       `json:"fill,omitempty"`
	Text    string       `json:"text,omitempty"`
	SizeIn  float64      `json:"size_in,omitempty"`
}

// DrawingAdded puts a new drawing on the table. Cause is always "draw".
type DrawingAdded struct {
	DrawingID string `json:"drawing_id"`
	Shape
	Cause string `json:"cause"`
}

// DrawingRemoved takes a drawing off the table, by erasing it, undoing the
// action that added it, or redoing an erase.
type DrawingRemoved struct {
	DrawingID string `json:"drawing_id"`
	Cause     string `json:"cause"`
}

// DrawingRestored puts a removed drawing back, by undoing an erase or
// redoing the action that added it. It carries the whole drawing, so a
// client that never saw it, or a reader of the log alone, can draw it.
type DrawingRestored struct {
	DrawingID string  `json:"drawing_id"`
	Cause     string  `json:"cause"`
	Drawing   Drawing `json:"drawing"`
}

// Drawing is a drawing on the table, or in the removed set.
type Drawing struct {
	ID   string          `json:"id"`
	Seat eventlog.SeatID `json:"seat"` // who drew it
	// Order is the seq of the event that added it. Drawings are drawn in
	// this order, and a restored drawing keeps its place.
	Order int64 `json:"order"`
	Shape
}

// History actions.
const (
	ActAdd   = "add"
	ActErase = "erase"
)

// HistoryEntry is one undoable drawing action.
type HistoryEntry struct {
	Act       string `json:"act"` // ActAdd or ActErase
	DrawingID string `json:"drawing_id"`
}

// History is one seat's undo and redo lists, most recent last.
type History struct {
	Undo []HistoryEntry `json:"undo"`
	Redo []HistoryEntry `json:"redo"`
}

// DrawingsInOrder returns the drawings on the table in draw order.
func (s *State) DrawingsInOrder() []Drawing {
	out := make([]Drawing, 0, len(s.Drawings))
	for _, d := range s.Drawings {
		out = append(out, d)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Order < out[j].Order })
	return out
}

// NextUndo returns the entry seat's undo would reverse, if any.
func (s *State) NextUndo(seat eventlog.SeatID) (HistoryEntry, bool) {
	return top(s.History[seat], false)
}

// NextRedo returns the entry seat's redo would repeat, if any.
func (s *State) NextRedo(seat eventlog.SeatID) (HistoryEntry, bool) {
	return top(s.History[seat], true)
}

func top(h *History, redo bool) (HistoryEntry, bool) {
	if h == nil {
		return HistoryEntry{}, false
	}
	l := h.Undo
	if redo {
		l = h.Redo
	}
	if len(l) == 0 {
		return HistoryEntry{}, false
	}
	return l[len(l)-1], true
}

func (s *State) applyDrawingAdded(e eventlog.Event, d DrawingAdded) error {
	if err := s.drawingSeat(e); err != nil {
		return err
	}
	if d.DrawingID == "" || d.Cause != CauseDraw {
		return fmt.Errorf("%w: drawing.added with id %q and cause %q", ErrInconsistent, d.DrawingID, d.Cause)
	}
	if _, ok := s.Drawings[d.DrawingID]; ok {
		return fmt.Errorf("%w: drawing %q added twice", ErrInconsistent, d.DrawingID)
	}
	if _, ok := s.Removed[d.DrawingID]; ok {
		return fmt.Errorf("%w: drawing %q added twice", ErrInconsistent, d.DrawingID)
	}
	s.Drawings[d.DrawingID] = Drawing{ID: d.DrawingID, Seat: e.Seat, Order: e.Seq, Shape: d.Shape}
	h := s.history(e.Seat)
	h.Undo = append(h.Undo, HistoryEntry{Act: ActAdd, DrawingID: d.DrawingID})
	h.Redo = nil
	s.trimAndPrune(e.Seat)
	return nil
}

func (s *State) applyDrawingRemoved(e eventlog.Event, d DrawingRemoved) error {
	if err := s.drawingSeat(e); err != nil {
		return err
	}
	dr, ok := s.Drawings[d.DrawingID]
	if !ok {
		return fmt.Errorf("%w: removal of drawing %q, which is not on the table", ErrInconsistent, d.DrawingID)
	}
	// Undo of an add, or redo of an erase, must match the seat's history.
	var move func()
	switch d.Cause {
	case CauseErase:
		move = func() {
			h := s.history(e.Seat)
			h.Undo = append(h.Undo, HistoryEntry{Act: ActErase, DrawingID: d.DrawingID})
			h.Redo = nil
		}
	case CauseUndo:
		f, err := s.shift(e.Seat, false, HistoryEntry{Act: ActAdd, DrawingID: d.DrawingID})
		if err != nil {
			return err
		}
		move = f
	case CauseRedo:
		f, err := s.shift(e.Seat, true, HistoryEntry{Act: ActErase, DrawingID: d.DrawingID})
		if err != nil {
			return err
		}
		move = f
	default:
		return fmt.Errorf("%w: drawing.removed with cause %q", ErrInconsistent, d.Cause)
	}
	delete(s.Drawings, d.DrawingID)
	s.Removed[d.DrawingID] = dr
	move()
	s.forgetForOthers(e.Seat, d.DrawingID)
	s.trimAndPrune(e.Seat)
	return nil
}

func (s *State) applyDrawingRestored(e eventlog.Event, d DrawingRestored) error {
	if err := s.drawingSeat(e); err != nil {
		return err
	}
	dr, ok := s.Removed[d.DrawingID]
	if !ok {
		return fmt.Errorf("%w: restore of drawing %q, which is not removed", ErrInconsistent, d.DrawingID)
	}
	if d.Drawing.ID != d.DrawingID || d.Drawing.Order != dr.Order || d.Drawing.Seat != dr.Seat {
		return fmt.Errorf("%w: restore of drawing %q carries drawing %q", ErrInconsistent, d.DrawingID, d.Drawing.ID)
	}
	var move func()
	switch d.Cause {
	case CauseUndo:
		f, err := s.shift(e.Seat, false, HistoryEntry{Act: ActErase, DrawingID: d.DrawingID})
		if err != nil {
			return err
		}
		move = f
	case CauseRedo:
		f, err := s.shift(e.Seat, true, HistoryEntry{Act: ActAdd, DrawingID: d.DrawingID})
		if err != nil {
			return err
		}
		move = f
	default:
		return fmt.Errorf("%w: drawing.restored with cause %q", ErrInconsistent, d.Cause)
	}
	delete(s.Removed, d.DrawingID)
	s.Drawings[d.DrawingID] = dr
	move()
	s.forgetForOthers(e.Seat, d.DrawingID)
	s.trimAndPrune(e.Seat)
	return nil
}

// drawingSeat checks that a drawing event names a seat in the session.
func (s *State) drawingSeat(e eventlog.Event) error {
	if _, ok := s.Seats[e.Seat]; !ok {
		return fmt.Errorf("%w: %s by %q, who has no seat", ErrInconsistent, e.Type, e.Seat)
	}
	return nil
}

// shift checks that want is the top of seat's undo list (or redo list, if
// redo), and returns a func that moves it to the other list. It changes
// nothing itself, so the caller can still fail cleanly.
func (s *State) shift(seat eventlog.SeatID, redo bool, want HistoryEntry) (func(), error) {
	got, ok := top(s.History[seat], redo)
	if !ok || got != want {
		list := "undo"
		if redo {
			list = "redo"
		}
		return nil, fmt.Errorf("%w: %s of %s %q does not match the top of %s's %s list", ErrInconsistent, list, want.Act, want.DrawingID, seat, list)
	}
	return func() {
		h := s.History[seat]
		if redo {
			h.Redo = h.Redo[:len(h.Redo)-1]
			h.Undo = append(h.Undo, want)
		} else {
			h.Undo = h.Undo[:len(h.Undo)-1]
			h.Redo = append(h.Redo, want)
		}
	}, nil
}

func (s *State) history(seat eventlog.SeatID) *History {
	h := s.History[seat]
	if h == nil {
		h = &History{}
		s.History[seat] = h
	}
	return h
}

// forgetForOthers drops every other seat's history entries for id: your
// undo never reverses what someone else deliberately did (ADR-007).
func (s *State) forgetForOthers(seat eventlog.SeatID, id string) {
	drop := func(e HistoryEntry) bool { return e.DrawingID == id }
	for other, h := range s.History {
		if other == seat {
			continue
		}
		h.Undo = slices.DeleteFunc(h.Undo, drop)
		h.Redo = slices.DeleteFunc(h.Redo, drop)
	}
}

// trimAndPrune caps seat's undo list and forgets removed drawings that no
// history can bring back.
func (s *State) trimAndPrune(seat eventlog.SeatID) {
	if h := s.History[seat]; h != nil && len(h.Undo) > HistoryLimit {
		h.Undo = slices.Clone(h.Undo[len(h.Undo)-HistoryLimit:])
	}
	if len(s.Removed) == 0 {
		return
	}
	wanted := map[string]bool{}
	for _, h := range s.History {
		for _, e := range h.Undo {
			wanted[e.DrawingID] = true
		}
		for _, e := range h.Redo {
			wanted[e.DrawingID] = true
		}
	}
	for id := range s.Removed {
		if !wanted[id] {
			delete(s.Removed, id)
		}
	}
}
