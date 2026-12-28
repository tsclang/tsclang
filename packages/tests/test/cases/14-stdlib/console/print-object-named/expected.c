#include "runtime.h"

typedef struct { int32_t x; int32_t y; } Point;

int main(void) {
    TSC_INIT();
    Point p = { .x = 0, .y = 0 };
    tsc_out_str("Point { ");
    tsc_out_str("x: ");
    tsc_out_i32(p.x);
    tsc_out_str(", y: ");
    tsc_out_i32(p.y);
    tsc_out_str(" }");
    tsc_out_ch('\n');
    return 0;
}
