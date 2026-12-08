#include "runtime.h"
#include <stdlib.h>

typedef struct { int32_t x; } Point;

static Point Point_new(int32_t x) {
    Point self = {0};
    self.x = x;
    return self;
}

static Point *Point_clone(const Point *self) {
    Point *_r = (Point *)tsc_malloc(sizeof(Point));
    *_r = *self;
    return _r;
}

int main(void) {
    TSC_INIT();
    Point *_heap_0 = (Point *)tsc_malloc(sizeof(Point));
    *_heap_0 = Point_new(7);
    Point *a = _heap_0;
    Point *b = Point_clone(a);
    b->x = 42;
    tsc_out_i32(a->x);
    tsc_out_ch('\n');
    tsc_out_i32(b->x);
    tsc_out_ch('\n');
    return 0;
}
