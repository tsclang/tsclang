#include "runtime.h"

typedef struct { double x; double y; } Coords;

int main(void) {
    TSC_INIT();
    Coords c = { .x = 1.0, .y = 2.0 };
    tsc_out_f64((double)(c.x));
    tsc_out_ch('\n');
    return 0;
}
