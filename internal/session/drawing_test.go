package session

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"

	"github.com/njdaniel/chartroom/internal/eventlog"
	"github.com/njdaniel/chartroom/internal/protocol"
	"github.com/njdaniel/chartroom/internal/table"
)

func pen(points ...[2]float64) protocol.DrawingAdd {
	return protocol.DrawingAdd{Kind: table.DrawPen, Points: points, Color: "#FF8800", WidthIn: 0.1}
}

// drawTable is a session with two seats, a (the GM) and b.
type drawSession struct {
	t    *testing.T
	f    fixture
	id   string
	a, b eventlog.SeatID
	n    int
}

func newDrawSession(t *testing.T) *drawSession {
	f := newFixture(t, nil)
	id, a := f.table(t)
	b, _, err := f.m.Join(context.Background(), id, "Ada")
	if err != nil {
		t.Fatal(err)
	}
	return &drawSession{t: t, f: f, id: id, a: a, b: b.ID}
}

// do submits an intent and returns the one event it made.
func (d *drawSession) do(seat eventlog.SeatID, kind string, data any) eventlog.Event {
	d.t.Helper()
	d.n++
	if _, err := d.f.m.Submit(context.Background(), d.id, seat, intent(fmt.Sprintf("i_%d", d.n), kind, data)); err != nil {
		d.t.Fatalf("%s: %v", kind, err)
	}
	events := d.f.events(d.t, d.id)
	return events[len(events)-1]
}

func (d *drawSession) refused(seat eventlog.SeatID, kind string, data any, code string) {
	d.t.Helper()
	d.n++
	_, err := d.f.m.Submit(context.Background(), d.id, seat, intent(fmt.Sprintf("i_%d", d.n), kind, data))
	var r *Rejection
	if !errors.As(err, &r) || r.Code != code {
		d.t.Fatalf("%s: got %v, want rejection %s", kind, err, code)
	}
}

func (d *drawSession) draw(seat eventlog.SeatID) string {
	d.t.Helper()
	e := d.do(seat, protocol.KindDrawingAdd, pen([2]float64{0, 0}, [2]float64{1, 1}))
	return data[table.DrawingAdded](d.t, e).DrawingID
}

func TestDrawingAddMakesADrawing(t *testing.T) {
	d := newDrawSession(t)
	e := d.do(d.a, protocol.KindDrawingAdd, protocol.DrawingAdd{
		Kind: table.DrawRect, Points: [][2]float64{{1, 2}, {5, 6}}, Color: "#AABBCC", WidthIn: 0.05, Fill: "#112233",
	})
	got := data[table.DrawingAdded](t, e)
	if e.Type != table.TypeDrawingAdded || e.Seat != d.a || !strings.HasPrefix(got.DrawingID, "d_") || len(got.DrawingID) != 34 {
		t.Fatalf("event %s by %s, drawing %+v", e.Type, e.Seat, got)
	}
	if got.Cause != table.CauseDraw || got.Color != "#aabbcc" || got.Fill != "#112233" || got.Kind != table.DrawRect {
		t.Errorf("drawing.added = %+v", got)
	}

	e = d.do(d.b, protocol.KindDrawingAdd, protocol.DrawingAdd{
		Kind: table.DrawText, Points: [][2]float64{{3, 3}}, Color: "#ffffff", WidthIn: 0.01, Text: "Hold here\nuntil dawn", SizeIn: 0.5,
	})
	if got := data[table.DrawingAdded](t, e); got.Text != "Hold here\nuntil dawn" || got.SizeIn != 0.5 {
		t.Errorf("text drawing = %+v", got)
	}
}

func TestEraseUndoRedo(t *testing.T) {
	d := newDrawSession(t)
	first := d.draw(d.a)
	second := d.draw(d.a)

	e := d.do(d.a, protocol.KindDrawingUndo, protocol.DrawingUndo{})
	if got := data[table.DrawingRemoved](t, e); e.Type != table.TypeDrawingRemoved || got != (table.DrawingRemoved{DrawingID: second, Cause: table.CauseUndo}) {
		t.Fatalf("undo made %s %+v", e.Type, got)
	}
	e = d.do(d.a, protocol.KindDrawingRedo, protocol.DrawingRedo{})
	if got := data[table.DrawingRestored](t, e); e.Type != table.TypeDrawingRestored || got.DrawingID != second || got.Cause != table.CauseRedo || got.Drawing.ID != second || len(got.Drawing.Points) != 2 {
		t.Fatalf("redo made %s %+v", e.Type, got)
	}

	// b erases a's first drawing; b's undo restores it, and a's undo now
	// reaches only a's second drawing.
	e = d.do(d.b, protocol.KindDrawingErase, protocol.DrawingErase{DrawingID: first})
	if got := data[table.DrawingRemoved](t, e); got != (table.DrawingRemoved{DrawingID: first, Cause: table.CauseErase}) {
		t.Fatalf("erase made %+v", got)
	}
	e = d.do(d.b, protocol.KindDrawingUndo, protocol.DrawingUndo{})
	if got := data[table.DrawingRestored](t, e); got.DrawingID != first || got.Cause != table.CauseUndo || got.Drawing.Seat != d.a {
		t.Fatalf("b's undo made %+v", got)
	}
	e = d.do(d.a, protocol.KindDrawingUndo, protocol.DrawingUndo{})
	if got := data[table.DrawingRemoved](t, e); got.DrawingID != second {
		t.Fatalf("a's undo removed %s, want %s", got.DrawingID, second)
	}
	d.refused(d.a, protocol.KindDrawingUndo, protocol.DrawingUndo{}, protocol.CodeNothingToUndo)
	d.do(d.b, protocol.KindDrawingRedo, protocol.DrawingRedo{}) // b erases first again
	d.refused(d.b, protocol.KindDrawingRedo, protocol.DrawingRedo{}, protocol.CodeNothingToRedo)
}

func TestUndoHistorySurvivesAReload(t *testing.T) {
	d := newDrawSession(t)
	drawn := d.draw(d.a)
	// A second manager over the same database rebuilds the session from the
	// log, as a restarted server does.
	d.f.m.Close()
	d.f.m = NewManager(d.f.cfg)
	t.Cleanup(d.f.m.Close)
	e := d.do(d.a, protocol.KindDrawingUndo, protocol.DrawingUndo{})
	if got := data[table.DrawingRemoved](t, e); got.DrawingID != drawn {
		t.Fatalf("undo after reload removed %q, want %q", got.DrawingID, drawn)
	}
}

func TestInvalidDrawingIntents(t *testing.T) {
	d := newDrawSession(t)
	drawn := d.draw(d.a)
	before := len(d.f.events(t, d.id))

	add := func(edit func(*protocol.DrawingAdd)) protocol.DrawingAdd {
		p := pen([2]float64{0, 0}, [2]float64{1, 1})
		edit(&p)
		return p
	}
	many := make([][2]float64, MaxPenPoints+1)
	for name, tc := range map[string]struct {
		kind string
		data any
		code string
	}{
		"unknown kind":        {protocol.KindDrawingAdd, add(func(p *protocol.DrawingAdd) { p.Kind = "star" }), protocol.CodeBadIntent},
		"pen of one point":    {protocol.KindDrawingAdd, add(func(p *protocol.DrawingAdd) { p.Points = p.Points[:1] }), protocol.CodeBadIntent},
		"pen too long":        {protocol.KindDrawingAdd, add(func(p *protocol.DrawingAdd) { p.Points = many }), protocol.CodeBadIntent},
		"arrow of 3 points":   {protocol.KindDrawingAdd, add(func(p *protocol.DrawingAdd) { p.Kind = table.DrawArrow; p.Points = append(p.Points, [2]float64{2, 2}) }), protocol.CodeBadIntent},
		"text of 2 points":    {protocol.KindDrawingAdd, add(func(p *protocol.DrawingAdd) { p.Kind = table.DrawText; p.Text = "x"; p.SizeIn = 1 }), protocol.CodeBadIntent},
		"point off the table": {protocol.KindDrawingAdd, add(func(p *protocol.DrawingAdd) { p.Points[1][0] = MaxCoordIn + 1 }), protocol.CodeBadIntent},
		"bad colour":          {protocol.KindDrawingAdd, add(func(p *protocol.DrawingAdd) { p.Color = "orange" }), protocol.CodeBadIntent},
		"too thin":            {protocol.KindDrawingAdd, add(func(p *protocol.DrawingAdd) { p.WidthIn = 0.001 }), protocol.CodeBadIntent},
		"too thick":           {protocol.KindDrawingAdd, add(func(p *protocol.DrawingAdd) { p.WidthIn = MaxStrokeIn + 1 }), protocol.CodeBadIntent},
		"fill on a pen":       {protocol.KindDrawingAdd, add(func(p *protocol.DrawingAdd) { p.Fill = "#000000" }), protocol.CodeBadIntent},
		"bad fill":            {protocol.KindDrawingAdd, add(func(p *protocol.DrawingAdd) { p.Kind = table.DrawEllipse; p.Fill = "blue" }), protocol.CodeBadIntent},
		"text on a pen":       {protocol.KindDrawingAdd, add(func(p *protocol.DrawingAdd) { p.Text = "hi" }), protocol.CodeBadIntent},
		"empty text": {protocol.KindDrawingAdd, add(func(p *protocol.DrawingAdd) {
			p.Kind, p.Points, p.SizeIn = table.DrawText, p.Points[:1], 1
		}), protocol.CodeBadIntent},
		"long text": {protocol.KindDrawingAdd, add(func(p *protocol.DrawingAdd) {
			p.Kind, p.Points, p.SizeIn, p.Text = table.DrawText, p.Points[:1], 1, strings.Repeat("x", MaxTextLen+1)
		}), protocol.CodeBadIntent},
		"text with a tab": {protocol.KindDrawingAdd, add(func(p *protocol.DrawingAdd) {
			p.Kind, p.Points, p.SizeIn, p.Text = table.DrawText, p.Points[:1], 1, "a\tb"
		}), protocol.CodeBadIntent},
		"text too small": {protocol.KindDrawingAdd, add(func(p *protocol.DrawingAdd) {
			p.Kind, p.Points, p.SizeIn, p.Text = table.DrawText, p.Points[:1], 0.01, "x"
		}), protocol.CodeBadIntent},
		"erase unknown":   {protocol.KindDrawingErase, protocol.DrawingErase{DrawingID: "d_nope"}, protocol.CodeNoDrawing},
		"undo with data":  {protocol.KindDrawingUndo, map[string]any{"drawing_id": drawn}, protocol.CodeBadIntent},
		"nothing to redo": {protocol.KindDrawingRedo, protocol.DrawingRedo{}, protocol.CodeNothingToRedo},
	} {
		t.Run(name, func(t *testing.T) {
			d.t = t
			d.refused(d.a, tc.kind, tc.data, tc.code)
		})
	}
	d.t = t
	d.refused(d.b, protocol.KindDrawingUndo, protocol.DrawingUndo{}, protocol.CodeNothingToUndo) // b drew nothing
	if after := len(d.f.events(t, d.id)); after != before {
		t.Fatalf("rejected intents appended %d events", after-before)
	}
}

func TestDrawingSizeLimit(t *testing.T) {
	d := newDrawSession(t)
	// A full-length pen stroke at 1/100 in fits within the drawing limit...
	pts := make([][2]float64, MaxPenPoints)
	for i := range pts {
		pts[i] = [2]float64{12345.67 + float64(i), -9876.54}
	}
	full := pen(pts...)
	if b, _ := json.Marshal(full); len(b) > MaxDrawingLen {
		t.Fatalf("a full stroke is %d bytes, over the %d limit", len(b), MaxDrawingLen)
	}
	d.do(d.a, protocol.KindDrawingAdd, full)
	// ...but other intents keep M0's limit.
	d.refused(d.a, protocol.KindDiceRoll, protocol.DiceRoll{Expr: "1d6", Label: strings.Repeat("x", maxIntentLen)}, protocol.CodeBadIntent)
	raw := protocol.Intent{ID: "i_big", Kind: protocol.KindDrawingAdd, Data: json.RawMessage(`"` + strings.Repeat("x", MaxDrawingLen) + `"`)}
	if _, err := d.f.m.Submit(context.Background(), d.id, d.a, raw); err == nil {
		t.Fatal("an over-limit drawing.add was accepted")
	}
}
