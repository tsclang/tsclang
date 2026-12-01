#include "runtime.h"

typedef struct { int32_t x; int32_t y; } Point;

static Point Point_new(int32_t x, int32_t y) {
    Point self = {0};
    self.x = x;
    self.y = y;
    return self;
}

int32_t _ext_Point_manhattanDistance(Point _self) {
    return (int32_t)((uint32_t)_self.x + (uint32_t)_self.y);
}

int main(void) {
    TSC_INIT();
    Point p = Point_new(3, 4);
    tsc_out_i32(_ext_Point_manhattanDistance(p));
    tsc_out_ch('\n');
    return 0;
}
