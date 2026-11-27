package service

import (
	"context"

	"github.com/lyone0x/kern/internal/search"
)

type SearchService struct{ Search *search.Searcher }

func (s *SearchService) QuickOpen(ctx context.Context, query string) ([]search.File, error) {
	return s.Search.Index.QuickOpen(ctx, query)
}
func (s *SearchService) SearchText(ctx context.Context, query string, opts search.Options) (search.Results, error) {
	return s.Search.SearchText(ctx, query, opts)
}
func (s *SearchService) CancelSearch(requestID string) { s.Search.Cancel(requestID) }
