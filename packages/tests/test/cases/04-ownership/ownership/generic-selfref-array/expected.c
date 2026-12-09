#include "runtime.h"

typedef struct Tree_i32 Tree_i32;
typedef struct { Tree_i32 *data; size_t length; size_t capacity; } Array_Tree_i32;
struct Tree_i32 { int32_t val; Array_Tree_i32 kids; };

#define tsc_array_free_Tree_i32(arr) do { Array_Tree_i32 *_a_ = (arr); if (_a_->data) { for (size_t _i_ = 0; _i_ < _a_->length; _i_++) Tree_i32_free(&_a_->data[_i_]); if (_a_->capacity > 0) _tsc_arr_data_free(_a_->data); } _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; } while(0)
#define tsc_array_push_Tree_i32(arr, ...) do { Array_Tree_i32 *_a_ = (arr); Tree_i32 _v_ = (__VA_ARGS__); if (_a_->length >= _a_->capacity) { size_t _nc_ = _a_->capacity == 0 ? 8 : _a_->capacity * 2; _a_->data = (Tree_i32*)_tsc_arr_data_realloc(_a_->data, _nc_ * sizeof(Tree_i32)); _a_->capacity = _nc_; } _a_->data[_a_->length++] = _v_; } while(0)

static void Tree_i32_free(Tree_i32 *self) {
    if (!self) return;
    tsc_array_free_Tree_i32(&self->kids);
}

void _tsc_main(void) {
    Tree_i32 t = {0};
    t.val = 4;
    Tree_i32 kid = {0};
    kid.val = 6;
    tsc_array_push_Tree_i32(&t.kids, kid);
    kid = (Tree_i32){0};
    tsc_out_u64((uint64_t)t.kids.length);
    tsc_out_ch('\n');
    tsc_out_i32(t.kids.data[0].val);
    tsc_out_ch('\n');
    Tree_i32_free(&kid);
    Tree_i32_free(&t);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
