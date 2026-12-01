#include "runtime.h"

typedef struct { int32_t x; int32_t y; } Point;

int main(void) {
    TSC_INIT();
    Point p = { .x = 0, .y = 0 };
    p.x = 1;
    p.y = 2;
    Point p2 = {.x = p.x, .y = p.y};
    tsc_out_i32(p2.x);
    tsc_out_ch('\n');
    tsc_out_i32(p2.y);
    tsc_out_ch('\n');
    return 0;
}
