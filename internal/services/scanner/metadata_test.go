package scanner

import "testing"

func TestParseGainDB(t *testing.T) {
	tests := []struct {
		name string
		in   string
		want float64
	}{
		{name: "negative dB", in: "-6.50 dB", want: -6.5},
		{name: "positive dB", in: "+2.25 dB", want: 2.25},
		{name: "bare zero", in: "0", want: 0},
		{name: "empty", in: "", want: 0},
		{name: "NaN dB", in: "NaN dB", want: 0},
		{name: "lowercase nan", in: "nan", want: 0},
		{name: "positive Inf dB", in: "+Inf dB", want: 0},
		{name: "negative Inf dB", in: "-Inf dB", want: 0},
		{name: "invalid string", in: "not-a-number", want: 0},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if got := parseGainDB(tc.in); got != tc.want {
				t.Errorf("parseGainDB(%q) = %v, want %v", tc.in, got, tc.want)
			}
		})
	}
}

func TestFirstGainDBFallsBackAfterNaN(t *testing.T) {
	// R128 0 => 0/256 + 5 = 5.0 dB.
	if got := firstGainDB("NaN dB", "0"); got != 5.0 {
		t.Fatalf("firstGainDB(NaN, 0) = %v, want 5.0", got)
	}
	if got := firstGainDB("NaN dB", ""); got != 0 {
		t.Fatalf("firstGainDB(NaN, empty) = %v, want 0", got)
	}
}
