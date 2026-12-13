package table

import (
	"errors"
	"fmt"
	"strings"
	"testing"

	"github.com/njdaniel/chartroom/internal/eventlog"
)

// drawTable folds a session with two seats, a and b, and returns it with the
// next free seq.
type drawTable struct {
	t   *testing.T
	s   *State
	seq int64
}

func newDrawTable(t *testing.T) *drawTable {
	d := &drawTable{t: t, s: New("s_1")}
	d.apply("", TypeSessionCreated, SessionCreated{Name: "Plan", DiceSeed: strings.Repeat("ab", 32)})
	d.apply("", TypeSeatJoined, SeatJoined{SeatID: "seat_a", DisplayName: "A", Role: RoleGM})
	d.apply("", TypeSeatJoined, SeatJoined{SeatID: "seat_b", DisplayName: "B", Role: RolePlayer})
	return d
}

func (d *drawTable) event(seat eventlog.SeatID, typ string, data any) eventlog.Event {
	e := ev(d.seq+1, typ, data)
	e.Seat = seat
	return e
}

func (d *drawTable) apply(seat eventlog.SeatID, typ string, data any) {
	d.t.Helper()
	if err := d.s.Apply(d.event(seat, typ, data)); err != nil {
		d.t.Fatal(err)
	}
	d.seq++
}

// refuse checks that the event is rejected and leaves the state unchanged.
func (d *drawTable) refuse(seat eventlog.SeatID, typ string, data any) {
	d.t.Helper()
	before := asJSON(d.t, d.s)
	err := d.s.Apply(d.event(seat, typ, data))
	if !errors.Is(err, ErrInconsistent) {
		d.t.Fatalf("%s by %s: got %v, want ErrInconsistent", typ, seat, err)
	}
	if after := asJSON(d.t, d.s); after != before {
		d.t.Fatalf("%s by %s changed state on error", typ, seat)
	}
}

func (d *drawTable) draw(seat eventlog.SeatID, id string) {
	d.t.Helper()
	d.apply(seat, TypeDrawingAdded, DrawingAdded{
		DrawingID: id, Cause: CauseDraw,
		Shape: Shape{Kind: DrawPen, Points: [][2]float64{{0, 0}, {1, 1}}, Color: "#ffffff", WidthIn: 0.1},
	})
}

func (d *drawTable) remove(seat eventlog.SeatID, id, cause string) {
	d.t.Helper()
	d.apply(seat, TypeDrawingRemoved, DrawingRemoved{DrawingID: id, Cause: cause})
}

func (d *drawTable) restore(seat eventlog.SeatID, id, cause string) {
	d.t.Helper()
	d.apply(seat, TypeDrawingRestored, DrawingRestored{DrawingID: id, Cause: cause, Drawing: d.s.Removed[id]})
}

// onTable returns the ids on the table in draw order.
func (d *drawTable) onTable() string {
	var ids []string
	for _, dr := range d.s.DrawingsInOrder() {
		ids = append(ids, dr.ID)
	}
	return strings.Join(ids, ",")
}

func (d *drawTable) wantTable(want string) {
	d.t.Helper()
	if got := d.onTable(); got != want {
		d.t.Fatalf("on the table: got %q, want %q", got, want)
	}
}

func (d *drawTable) wantNext(seat eventlog.SeatID, undo, redo string) {
	d.t.Helper()
	str := func(e HistoryEntry, ok bool) string {
		if !ok {
			return ""
		}
		return e.Act + " " + e.DrawingID
	}
	if got := str(d.s.NextUndo(seat)); got != undo {
		d.t.Errorf("%s's next undo: got %q, want %q", seat, got, undo)
	}
	if got := str(d.s.NextRedo(seat)); got != redo {
		d.t.Errorf("%s's next redo: got %q, want %q", seat, got, redo)
	}
}

func TestDrawUndoRedo(t *testing.T) {
	d := newDrawTable(t)
	d.draw("seat_a", "d_1")
	d.draw("seat_a", "d_2")
	d.wantTable("d_1,d_2")
	d.wantNext("seat_a", "add d_2", "")

	d.remove("seat_a", "d_2", CauseUndo) // undo the second stroke
	d.wantTable("d_1")
	d.wantNext("seat_a", "add d_1", "add d_2")

	d.restore("seat_a", "d_2", CauseRedo) // and redo it
	d.wantTable("d_1,d_2")
	d.wantNext("seat_a", "add d_2", "")

	d.remove("seat_a", "d_1", CauseErase) // erase, then undo the erase
	d.wantTable("d_2")
	d.restore("seat_a", "d_1", CauseUndo)
	d.wantTable("d_1,d_2") // back in its original place
	d.wantNext("seat_a", "add d_2", "erase d_1")

	d.remove("seat_a", "d_1", CauseRedo) // redo the erase
	d.wantTable("d_2")
	d.wantNext("seat_a", "erase d_1", "")
}

func TestNewActionClearsRedo(t *testing.T) {
	d := newDrawTable(t)
	d.draw("seat_a", "d_1")
	d.remove("seat_a", "d_1", CauseUndo)
	d.wantNext("seat_a", "", "add d_1")
	d.draw("seat_a", "d_2")
	d.wantNext("seat_a", "add d_2", "")
	if _, ok := d.s.Removed["d_1"]; ok {
		t.Error("d_1 is still kept although no history can bring it back")
	}
}

func TestUndoOnlyTouchesYourOwnActions(t *testing.T) {
	d := newDrawTable(t)
	d.draw("seat_a", "d_1")
	d.draw("seat_b", "d_2")
	d.wantNext("seat_a", "add d_1", "")
	d.wantNext("seat_b", "add d_2", "")

	// b erases a's drawing: a can no longer undo its add, so a's undo can
	// never bring back (or remove again) what b deliberately erased.
	d.remove("seat_b", "d_1", CauseErase)
	d.wantNext("seat_a", "", "")
	d.wantNext("seat_b", "erase d_1", "")
	d.refuse("seat_a", TypeDrawingRemoved, DrawingRemoved{DrawingID: "d_2", Cause: CauseUndo})

	// b undoes the erase; a's history stays clear of d_1.
	d.restore("seat_b", "d_1", CauseUndo)
	d.wantTable("d_1,d_2")
	d.wantNext("seat_a", "", "")
	d.wantNext("seat_b", "add d_2", "erase d_1")
}

func TestOthersRedoIsDroppedToo(t *testing.T) {
	d := newDrawTable(t)
	d.draw("seat_a", "d_1")
	d.remove("seat_a", "d_1", CauseErase)
	d.restore("seat_a", "d_1", CauseUndo) // a could redo the erase
	d.wantNext("seat_a", "add d_1", "erase d_1")

	d.remove("seat_b", "d_1", CauseErase)
	d.wantNext("seat_a", "", "")
	d.wantNext("seat_b", "erase d_1", "")
}

func TestHistoryLimit(t *testing.T) {
	d := newDrawTable(t)
	for i := range HistoryLimit + 5 {
		d.draw("seat_a", fmt.Sprintf("d_%d", i))
	}
	if n := len(d.s.History["seat_a"].Undo); n != HistoryLimit {
		t.Fatalf("undo list has %d entries, want %d", n, HistoryLimit)
	}
	// The oldest are gone: the first entry is the sixth drawing.
	if got := d.s.History["seat_a"].Undo[0].DrawingID; got != "d_5" {
		t.Errorf("oldest undoable drawing is %s, want d_5", got)
	}
}

func TestPruneRemovedWhenHistoryForgetsIt(t *testing.T) {
	d := newDrawTable(t)
	d.draw("seat_a", "d_1")
	d.remove("seat_b", "d_1", CauseErase) // b can undo this
	if _, ok := d.s.Removed["d_1"]; !ok {
		t.Fatal("d_1 should be kept while b can undo the erase")
	}
	for i := range HistoryLimit {
		d.draw("seat_b", fmt.Sprintf("d_x%d", i)) // pushes the erase out of b's history
	}
	if _, ok := d.s.Removed["d_1"]; ok {
		t.Error("d_1 is kept although no history refers to it")
	}
}

func TestDrawingEventsRejectInconsistency(t *testing.T) {
	d := newDrawTable(t)
	d.draw("seat_a", "d_1")
	pen := Shape{Kind: DrawPen, Points: [][2]float64{{0, 0}, {1, 1}}, Color: "#ffffff", WidthIn: 0.1}

	d.refuse("seat_a", TypeDrawingAdded, DrawingAdded{DrawingID: "d_1", Cause: CauseDraw, Shape: pen})
	d.refuse("seat_a", TypeDrawingAdded, DrawingAdded{DrawingID: "", Cause: CauseDraw, Shape: pen})
	d.refuse("seat_a", TypeDrawingAdded, DrawingAdded{DrawingID: "d_9", Cause: CauseUndo, Shape: pen})
	d.refuse("seat_x", TypeDrawingAdded, DrawingAdded{DrawingID: "d_9", Cause: CauseDraw, Shape: pen})
	d.refuse("", TypeDrawingAdded, DrawingAdded{DrawingID: "d_9", Cause: CauseDraw, Shape: pen})

	d.refuse("seat_a", TypeDrawingRemoved, DrawingRemoved{DrawingID: "d_9", Cause: CauseErase})
	d.refuse("seat_a", TypeDrawingRemoved, DrawingRemoved{DrawingID: "d_1", Cause: CauseDraw})
	d.refuse("seat_a", TypeDrawingRemoved, DrawingRemoved{DrawingID: "d_1", Cause: CauseRedo}) // nothing to redo
	d.refuse("seat_b", TypeDrawingRemoved, DrawingRemoved{DrawingID: "d_1", Cause: CauseUndo}) // not b's action

	d.refuse("seat_a", TypeDrawingRestored, DrawingRestored{DrawingID: "d_1", Cause: CauseUndo}) // on the table
	d.remove("seat_a", "d_1", CauseErase)
	kept := d.s.Removed["d_1"]
	d.refuse("seat_a", TypeDrawingRestored, DrawingRestored{DrawingID: "d_1", Cause: CauseRedo, Drawing: kept}) // top of undo, not redo
	d.refuse("seat_a", TypeDrawingRestored, DrawingRestored{DrawingID: "d_1", Cause: CauseErase, Drawing: kept})
	d.refuse("seat_a", TypeDrawingRestored, DrawingRestored{DrawingID: "d_1", Cause: CauseUndo}) // no drawing
	other := kept
	other.Order++
	d.refuse("seat_a", TypeDrawingRestored, DrawingRestored{DrawingID: "d_1", Cause: CauseUndo, Drawing: other}) // not the one removed
	d.refuse("seat_a", TypeDrawingAdded, DrawingAdded{DrawingID: "d_1", Cause: CauseDraw, Shape: pen})           // still in the removed set
}

func TestDrawingHistorySurvivesRefold(t *testing.T) {
	d := newDrawTable(t)
	var log []eventlog.Event
	record := func(seat eventlog.SeatID, typ string, data any) {
		log = append(log, d.event(seat, typ, data))
		d.apply(seat, typ, data)
	}
	pen := Shape{Kind: DrawArrow, Points: [][2]float64{{0, 0}, {3, 4}}, Color: "#ff0000", WidthIn: 0.2}
	record("seat_a", TypeDrawingAdded, DrawingAdded{DrawingID: "d_1", Cause: CauseDraw, Shape: pen})
	record("seat_b", TypeDrawingAdded, DrawingAdded{DrawingID: "d_2", Cause: CauseDraw, Shape: pen})
	record("seat_a", TypeDrawingRemoved, DrawingRemoved{DrawingID: "d_2", Cause: CauseErase})
	record("seat_a", TypeDrawingRestored, DrawingRestored{DrawingID: "d_2", Cause: CauseUndo, Drawing: d.s.Removed["d_2"]})

	// Fold the same log again from scratch, as a restarted server does.
	again := newDrawTable(t)
	for _, e := range log {
		if err := again.s.Apply(e); err != nil {
			t.Fatal(err)
		}
	}
	if a, b := asJSON(t, d.s), asJSON(t, again.s); a != b {
		t.Errorf("refold differs:\n%s\n%s", a, b)
	}
	again.wantNext("seat_a", "add d_1", "erase d_2")
}
