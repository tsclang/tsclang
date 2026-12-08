#include "runtime.h"
#include <stdlib.h>

typedef struct { int32_t x; String tag; } Point;

static Point Point_new(int32_t x, String t) {
    Point self = {0};
    self.x = x;
    { String _tsc_tmp = t; tsc_string_retain(_tsc_tmp); tsc_string_release(self.tag); self.tag = _tsc_tmp; }
    return self;
}

static Point *Point_clone(const Point *self) {
    Point *_r = (Point *)tsc_malloc(sizeof(Point));
    *_r = *self;
    tsc_string_retain(_r->tag);
    return _r;
}

int main(void) {
    TSC_INIT();
    String _arg_0 = tsc_string_concat(STR_LIT("bo"), STR_LIT("lt"));
    Point *_heap_1 = (Point *)tsc_malloc(sizeof(Point));
    *_heap_1 = Point_new(1, tsc_string_concat(STR_LIT("bo"), STR_LIT("lt")));
    Point *a = _heap_1;
    tsc_string_release(_arg_0);
    Point *b = Point_clone(a);
    b->x = 99;
    tsc_out_i32(a->x);
    tsc_out_ch('\n');
    tsc_out_i32(b->x);
    tsc_out_ch('\n');
    tsc_out_string(b->tag);
    tsc_out_ch('\n');
    return 0;
}
