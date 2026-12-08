#include "runtime.h"
#include <stdlib.h>

typedef struct { int32_t x; } Point;
typedef struct { Point * *data; size_t length; size_t capacity; } Array_Point;

#define tsc_array_free_Point(arr) do { Array_Point *_a_ = (arr); if (_a_->data) { for (size_t _i_ = 0; _i_ < _a_->length; _i_++) { if (_a_->data[_i_]) { Point_destructor(_a_->data[_i_]); tsc_free(_a_->data[_i_]); } } if (_a_->capacity > 0) free(_a_->data); } _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; } while(0)
#define tsc_array_push_Point(arr, ...) do { Array_Point *_a_ = (arr); Point * _v_ = (__VA_ARGS__); if (_a_->length >= _a_->capacity) { size_t _nc_ = _a_->capacity == 0 ? 8 : _a_->capacity * 2; _a_->data = (Point **)realloc(_a_->data, _nc_ * sizeof(Point *)); _a_->capacity = _nc_; } _a_->data[_a_->length++] = _v_; } while(0)
#define tsc_array_clone_Point(arr) ({ \
    Array_Point *_ca_ = (arr); \
    Array_Point _cr_; \
    _cr_.data = (Point **)_tsc_xmalloc(_ca_->length * sizeof(Point *)); \
    _cr_.length = _ca_->length; _cr_.capacity = _ca_->length; \
    for (size_t _ci_ = 0; _ci_ < _ca_->length; _ci_++) { _cr_.data[_ci_] = Point_clone(_ca_->data[_ci_]); } \
    _cr_; \
})

static Point Point_new(int32_t x) {
    Point self = {0};
    self.x = x;
    return self;
}

static void Point_destructor(Point *p) {
}

static Point *Point_clone(const Point *self) {
    Point *_r = (Point *)tsc_malloc(sizeof(Point));
    *_r = *self;
    return _r;
}

int main(void) {
    TSC_INIT();
    Point *_heap_1 = (Point *)tsc_malloc(sizeof(Point));
    *_heap_1 = Point_new(1);
    Point *_heap_2 = (Point *)tsc_malloc(sizeof(Point));
    *_heap_2 = Point_new(2);
    Point * _lit_0[] = {_heap_1, _heap_2};
    Array_Point arr = {.data = _lit_0, .length = 2, .capacity = 2};
    Array_Point c = tsc_array_clone_Point(&arr);
    c.data[0]->x = 99;
    tsc_out_i32(arr.data[0]->x);
    tsc_out_ch('\n');
    tsc_out_i32(c.data[0]->x);
    tsc_out_ch('\n');
    return 0;
}
