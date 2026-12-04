#include "runtime.h"

typedef struct { int32_t x; int32_t y; } Point;

static Point Point_new(int32_t v) {
    Point self = {0};
    self.x = v;
    self.y = v * 2;
    return self;
}

static Point p = {0};

int32_t sum(void) {
    return (int32_t)((uint32_t)p.x + (uint32_t)p.y);
}

void _tsc_main(void) {
    tsc_out_i32(sum());
    tsc_out_ch('\n');
}

int main(void) {
    TSC_INIT();
    p = Point_new(5);
    _tsc_main();
    return 0;
}
