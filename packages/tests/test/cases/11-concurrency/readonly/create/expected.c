#include "runtime.h"

typedef struct { int32_t x; int32_t y; } Point;

int main(void) {
    TSC_INIT();
    Point p = { .x = 0, .y = 0 };
    p.x = 10;
    p.y = 20;
    const Point ro = p;
    tsc_out_i32(ro.x);
    tsc_out_ch('\n');
    tsc_out_i32(ro.y);
    tsc_out_ch('\n');
    return 0;
}
