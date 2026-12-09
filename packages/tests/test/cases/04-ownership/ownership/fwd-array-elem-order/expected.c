#include "runtime.h"

typedef struct Node Node;
typedef struct { Node *data; size_t length; size_t capacity; } Array_Node;
typedef struct { Array_Node kids; } Box;
struct Node { int32_t v; };

#define tsc_array_free_Node(arr) do { Array_Node *_a_ = (arr); if (_a_->data && _a_->capacity > 0) _tsc_arr_data_free(_a_->data); _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; } while(0)
#define tsc_array_push_Node(arr, ...) do { Array_Node *_a_ = (arr); Node _v_ = (__VA_ARGS__); if (_a_->length >= _a_->capacity) { size_t _nc_ = _a_->capacity == 0 ? 8 : _a_->capacity * 2; _a_->data = (Node*)_tsc_arr_data_realloc(_a_->data, _nc_ * sizeof(Node)); _a_->capacity = _nc_; } _a_->data[_a_->length++] = _v_; } while(0)

static void Box_free(Box *self) {
    if (!self) return;
    tsc_array_free_Node(&self->kids);
}

void _tsc_main(void) {
    Box b = {0};
    Node n = {0};
    n.v = 9;
    tsc_array_push_Node(&b.kids, n);
    n = (Node){0};
    tsc_out_u64((uint64_t)b.kids.length);
    tsc_out_ch('\n');
    tsc_out_i32(b.kids.data[0].v);
    tsc_out_ch('\n');
    Box_free(&b);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
