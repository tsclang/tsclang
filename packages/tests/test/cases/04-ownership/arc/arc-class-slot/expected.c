#include "runtime.h"
#include <stdlib.h>

typedef struct { int32_t _refcount; int32_t _weakcount; int32_t v; } Node;
typedef struct { Node * *data; size_t length; size_t capacity; } Array_Node__;

#define tsc_array_free_Node__(arr) do { Array_Node__ *_a_ = (arr); if (_a_->data) { for (size_t _i_ = 0; _i_ < _a_->length; _i_++) { if (_a_->data[_i_]) { tsc_arc_release(_a_->data[_i_]); }; } if (_a_->capacity > 0) _tsc_arr_data_free(_a_->data); } _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; } while(0)
#define tsc_array_push_Node__(arr, ...) do { Array_Node__ *_a_ = (arr); Node * _v_ = (__VA_ARGS__); if (_a_->length >= _a_->capacity) { size_t _nc_ = _a_->capacity == 0 ? 8 : _a_->capacity * 2; _a_->data = (Node **)_tsc_arr_data_realloc(_a_->data, _nc_ * sizeof(Node *)); _a_->capacity = _nc_; } _a_->data[_a_->length++] = _v_; } while(0)

static Node Node_new(int32_t n) {
    Node self = {0};
    self.v = n;
    return self;
}

static int32_t Node_get(const Node *self) {
    return self->v;
}

int main(void) {
    TSC_INIT();
    Array_Node__ kids = {.data = NULL, .length = 0, .capacity = 0};
    Node *_tsc_arc_0 = tsc_arc_alloc(sizeof(Node));
    *_tsc_arc_0 = Node_new(41);
    _tsc_arc_0->_refcount = 1;
    Node *a = _tsc_arc_0;
    Node *b = tsc_arc_retain(a);
    tsc_array_push_Node__(&kids, (b && tsc_arc_retain(b), b));
    tsc_out_i32(Node_get(a));
    tsc_out_ch(' ');
    tsc_out_i32(Node_get(b));
    tsc_out_ch('\n');
    tsc_array_free_Node__(&kids);
    tsc_arc_release(b);
    tsc_arc_release(a);
    return 0;
}
