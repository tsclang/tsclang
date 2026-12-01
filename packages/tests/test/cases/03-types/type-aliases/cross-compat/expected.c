#include "runtime.h"

typedef struct { double x; double y; } Pt1;
typedef struct { double x; double y; } Pt2;

int main(void) {
    TSC_INIT();
    Pt1 a = { .x = 1.0, .y = 2.0 };
    Pt2 b = *(Pt2 *)&a;
    tsc_out_f64((double)(b.x));
    tsc_out_ch('\n');
    return 0;
}
