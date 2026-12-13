package visibility

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"

	"github.com/njdaniel/chartroom/internal/eventlog"
	"github.com/njdaniel/chartroom/internal/table"
)

const seed = "5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed"

func event(seq int64, typ string, data any) eventlog.Event {
	b, err := json.Marshal(data)
	if err != nil {
		panic(err)
	}
	return eventlog.Event{V: 1, ID: "e_1", Session: "s_1", Seq: seq, Type: typ, DataV: 1, Data: b}
}

func TestEventRemovesTheSeed(t *testing.T) {
	e := event(1, table.TypeSessionCreated, table.SessionCreated{Name: "Friday game", DiceSeed: seed})
	orig := string(e.Data)
	got, ok := M0{}.Event("seat_1", e, table.New("s_1"))
	if !ok {
		t.Fatal("session.created was dropped")
	}
	b, _ := json.Marshal(got)
	if strings.Contains(string(b), seed) || strings.Contains(string(b), "dice_seed") {
		t.Fatalf("filtered event still has the seed: %s", b)
	}
	if !strings.Contains(string(got.Data), `"Friday game"`) {
		t.Fatalf("filtered event lost the name: %s", got.Data)
	}
	if string(e.Data) != orig {
		t.Fatal("filter changed the original event's data")
	}
}

func TestEventDropsWhatItCannotRead(t *testing.T) {
	e := eventlog.Event{Session: "s_1", Seq: 1, Type: table.TypeSessionCreated, Data: json.RawMessage(`"` + seed + `"`)}
	if _, ok := (M0{}).Event("seat_1", e, nil); ok {
		t.Fatal("an unreadable session.created was passed through")
	}
}

var pen = table.Shape{Kind: table.DrawPen, Points: [][2]float64{{0, 0}, {1, 1}}, Color: "#ffffff", WidthIn: 0.1}

func TestEventPassesOtherEvents(t *testing.T) {
	for _, e := range []eventlog.Event{
		event(2, table.TypeSeatJoined, table.SeatJoined{SeatID: "seat_1", DisplayName: "Nick", Role: table.RoleGM}),
		event(3, table.TypeTokenPlaced, table.TokenPlaced{TokenID: "t_1", Color: "#000000", SizeIn: 1}),
		event(4, table.TypeDiceRolled, table.DiceRolled{Expr: "1d20", Terms: []table.DiceTerm{{Count: 1, Sides: 20, Results: []int{7}}}, Total: 7}),
		event(5, table.TypeDrawingAdded, table.DrawingAdded{DrawingID: "d_1", Cause: table.CauseDraw, Shape: pen}),
		event(6, table.TypeDrawingRemoved, table.DrawingRemoved{DrawingID: "d_1", Cause: table.CauseErase}),
		event(7, table.TypeDrawingRestored, table.DrawingRestored{DrawingID: "d_1", Cause: table.CauseUndo, Drawing: table.Drawing{ID: "d_1", Seat: "seat_1", Order: 5, Shape: pen}}),
	} {
		got, ok := M0{}.Event("seat_1", e, nil)
		if !ok || !reflect.DeepEqual(got, e) {
			t.Errorf("%s changed: %+v", e.Type, got)
		}
	}
}

func TestStateHasNoSeed(t *testing.T) {
	st := table.New("s_1")
	for i, e := range []eventlog.Event{
		event(1, table.TypeSessionCreated, table.SessionCreated{Name: "Friday game", DiceSeed: seed}),
		event(2, table.TypeSeatJoined, table.SeatJoined{SeatID: "seat_1", DisplayName: "Nick", Role: table.RoleGM}),
		event(3, table.TypeMapLoaded, table.MapLoaded{Asset: strings.Repeat("a", 64), WidthIn: 4, HeightIn: 4, Grid: &table.Grid{Kind: table.GridHex, SizeIn: 1}}),
		event(4, table.TypeTokenPlaced, table.TokenPlaced{TokenID: "t_1", Color: "#000000", SizeIn: 1}),
		event(5, table.TypeDiceRolled, table.DiceRolled{Expr: "1d20", Total: 7}),
	} {
		e.Seat = "seat_1"
		if err := st.Apply(e); err != nil {
			t.Fatalf("event %d: %v", i, err)
		}
	}

	got := M0{}.State("seat_1", st)
	b, _ := json.Marshal(got)
	if strings.Contains(string(b), seed) || strings.Contains(string(b), "dice_seed") {
		t.Fatalf("filtered state has the seed: %s", b)
	}
	if got.Name != "Friday game" || got.Seq != 5 || len(got.Seats) != 1 || len(got.Tokens) != 1 || len(got.Rolls) != 1 || got.Map.Grid.Kind != table.GridHex {
		t.Fatalf("filtered state lost something: %s", b)
	}

	// It is a copy: later changes to the table do not reach it.
	st.Tokens["t_2"] = table.Token{ID: "t_2"}
	st.Seats["seat_2"] = table.Seat{ID: "seat_2"}
	st.Map.Grid.SizeIn = 99
	st.Rolls[0].Total = 99
	if len(got.Tokens) != 1 || len(got.Seats) != 1 || got.Map.Grid.SizeIn != 1 || got.Rolls[0].Total != 7 {
		t.Fatal("filtered state shares data with the table")
	}
}

// Removed drawings and undo histories stay on the server: a seat sees only
// the drawings on the table, in draw order (ADR-007).
func TestStateHasNoRemovedDrawingsOrHistory(t *testing.T) {
	st := table.New("s_1")
	events := []eventlog.Event{
		event(1, table.TypeSessionCreated, table.SessionCreated{Name: "Plan", DiceSeed: seed}),
		event(2, table.TypeSeatJoined, table.SeatJoined{SeatID: "seat_1", DisplayName: "Nick", Role: table.RoleGM}),
		event(3, table.TypeDrawingAdded, table.DrawingAdded{DrawingID: "d_kept", Cause: table.CauseDraw, Shape: pen}),
		event(4, table.TypeDrawingAdded, table.DrawingAdded{DrawingID: "d_gone", Cause: table.CauseDraw, Shape: pen}),
		event(5, table.TypeDrawingAdded, table.DrawingAdded{DrawingID: "d_last", Cause: table.CauseDraw, Shape: pen}),
		event(6, table.TypeDrawingRemoved, table.DrawingRemoved{DrawingID: "d_gone", Cause: table.CauseErase}),
	}
	for i, e := range events {
		e.Seat = "seat_1"
		if err := st.Apply(e); err != nil {
			t.Fatalf("event %d: %v", i, err)
		}
	}
	if _, ok := st.Removed["d_gone"]; !ok {
		t.Fatal("the fold should keep d_gone, which undo can bring back")
	}

	got := M0{}.State("seat_1", st)
	b, _ := json.Marshal(got)
	for _, secret := range []string{"d_gone", `"removed"`, `"history"`, `"undo"`, `"redo"`} {
		if strings.Contains(string(b), secret) {
			t.Errorf("filtered state has %s: %s", secret, b)
		}
	}
	if len(got.Drawings) != 2 || got.Drawings[0].ID != "d_kept" || got.Drawings[1].ID != "d_last" {
		t.Fatalf("drawings = %+v, want d_kept then d_last", got.Drawings)
	}

	// A copy: a later drawing does not reach it.
	if err := st.Apply(event(7, table.TypeDrawingAdded, table.DrawingAdded{DrawingID: "d_new", Cause: table.CauseDraw, Shape: pen})); err == nil {
		t.Fatal("an event with no seat applied")
	}
	e := event(7, table.TypeDrawingAdded, table.DrawingAdded{DrawingID: "d_new", Cause: table.CauseDraw, Shape: pen})
	e.Seat = "seat_1"
	if err := st.Apply(e); err != nil {
		t.Fatal(err)
	}
	if len(got.Drawings) != 2 {
		t.Fatal("filtered state shares drawings with the table")
	}
}
